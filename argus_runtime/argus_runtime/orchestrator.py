from __future__ import annotations

import asyncio
import logging
import random
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Dict, List, Set

from argus_runtime import __version__
from argus_runtime.contracts import WorkerHeartbeat, WorkerResult, WorkerTask, WorkerType

logger = logging.getLogger("argus_runtime.orchestrator")


class ArgusOrchestrator:
    """AsyncIO supervisor for Prediction, Detection, Recovery, and Verification workers."""

    def __init__(self, runtime_instance: str = "runtime-local-1", max_queue_size: int = 200) -> None:
        self.runtime_instance = runtime_instance
        self.queues: Dict[WorkerType, asyncio.Queue[WorkerTask]] = {
            "prediction": asyncio.Queue(maxsize=max_queue_size),
            "detection": asyncio.Queue(maxsize=max_queue_size),
            "recovery": asyncio.Queue(maxsize=max_queue_size),
            "verification": asyncio.Queue(maxsize=max_queue_size),
        }
        self.handlers: Dict[WorkerType, Callable[[WorkerTask], Awaitable[Dict[str, Any]]]] = {}
        self.heartbeats: Dict[WorkerType, WorkerHeartbeat] = {
            wt: WorkerHeartbeat(worker_type=wt, runtime_instance=runtime_instance, version=__version__)
            for wt in self.queues
        }
        self.seen_idempotency_keys: Set[str] = set()
        self.results: List[WorkerResult] = []
        self.dead_letters: List[WorkerTask] = []
        self._stop_event = asyncio.Event()
        self._tasks: List[asyncio.Task[None]] = []

    def register_handler(
        self, worker_type: WorkerType, handler: Callable[[WorkerTask], Awaitable[Dict[str, Any]]]
    ) -> None:
        self.handlers[worker_type] = handler

    async def submit_task(self, task: WorkerTask) -> bool:
        if task.idempotency_key in self.seen_idempotency_keys:
            return False
        if task.expires_at <= datetime.now(timezone.utc):
            task.status = "expired"
            self.dead_letters.append(task)
            return False

        self.seen_idempotency_keys.add(task.idempotency_key)
        await self.queues[task.worker_type].put(task)
        self.heartbeats[task.worker_type].pending_tasks = self.queues[task.worker_type].qsize()
        return True

    async def _worker_loop(self, worker_type: WorkerType) -> None:
        hb = self.heartbeats[worker_type]
        queue = self.queues[worker_type]

        while not self._stop_event.is_set():
            hb.last_heartbeat = datetime.now(timezone.utc)
            hb.status = "running"
            try:
                task = await asyncio.wait_for(queue.get(), timeout=0.2)
            except asyncio.TimeoutError:
                continue

            if task.expires_at <= datetime.now(timezone.utc):
                task.status = "expired"
                self.dead_letters.append(task)
                queue.task_done()
                continue

            handler = self.handlers.get(worker_type)
            if not handler:
                queue.task_done()
                continue

            task.status = "leased"
            task.lease_owner = self.runtime_instance
            task.lease_expires_at = datetime.now(timezone.utc) + timedelta(seconds=60)
            task.attempts += 1

            start = time.perf_counter()
            try:
                output = await handler(task)
                duration_ms = (time.perf_counter() - start) * 1000
                task.status = "completed"
                hb.completed_tasks += 1
                hb.last_execution = datetime.now(timezone.utc)
                hb.avg_execution_ms = round(
                    ((hb.avg_execution_ms * (hb.completed_tasks - 1)) + duration_ms)
                    / hb.completed_tasks,
                    2,
                )
                self.results.append(
                    WorkerResult(
                        task_id=task.task_id,
                        worker_type=worker_type,
                        org_id=task.org_id,
                        success=True,
                        output=output,
                        duration_ms=round(duration_ms, 2),
                    )
                )
            except Exception as exc:
                duration_ms = (time.perf_counter() - start) * 1000
                hb.failed_tasks += 1
                hb.recent_error = str(exc)
                logger.exception("Worker %s failed on task %s", worker_type, task.task_id)

                if task.attempts < task.max_attempts:
                    backoff = (2 ** task.attempts) * 0.05 + random.uniform(0, 0.02)
                    await asyncio.sleep(backoff)
                    task.status = "pending"
                    await queue.put(task)
                else:
                    task.status = "dead_letter"
                    self.dead_letters.append(task)
                    self.results.append(
                        WorkerResult(
                            task_id=task.task_id,
                            worker_type=worker_type,
                            org_id=task.org_id,
                            success=False,
                            error=str(exc),
                            duration_ms=round(duration_ms, 2),
                        )
                    )
            finally:
                hb.pending_tasks = queue.qsize()
                queue.task_done()

        hb.status = "stopped"

    async def start(self) -> None:
        self._stop_event.clear()
        self._tasks = [
            asyncio.create_task(self._worker_loop(wt), name=f"worker-{wt}") for wt in self.queues
        ]

    async def stop(self) -> None:
        self._stop_event.set()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
            self._tasks.clear()
