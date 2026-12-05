from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List


@dataclass
class QueuedRecord:
    record_id: str
    collection: str
    payload: Dict[str, Any]
    collected_at: str


class OfflineQueue:
    """Durable, bounded SQLite offline queue with WAL mode, eviction diagnostics, and command leases."""

    def __init__(self, db_path: Path, max_rows: int = 5000) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.max_rows = max_rows
        self.dropped_count = 0
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.execute("PRAGMA busy_timeout=5000")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=FULL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS telemetry_queue (
                    created_seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    record_id TEXT UNIQUE NOT NULL,
                    collection TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    collected_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS executed_commands (
                    command_id TEXT PRIMARY KEY,
                    status TEXT NOT NULL DEFAULT 'executing',
                    claimed_at TEXT NOT NULL,
                    completed_at TEXT
                )
                """
            )

    @staticmethod
    def make_stable_id(collection: str, agent_id: str, collected_at: str) -> str:
        raw = f"{collection}:{agent_id}:{collected_at}:{uuid.uuid4().hex[:8]}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]

    def enqueue(
        self,
        collection: str,
        payload: Dict[str, Any],
        collected_at: str | None = None,
        record_id: str | None = None,
    ) -> str:
        ts = collected_at or datetime.now(timezone.utc).isoformat()
        rid = record_id or self.make_stable_id(collection, str(payload.get("agentId", "")), ts)
        payload_with_ts = {**payload, "collectedAt": ts}
        body = json.dumps(payload_with_ts, sort_keys=True)

        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO telemetry_queue (record_id, collection, payload_json, collected_at)
                VALUES (?, ?, ?, ?)
                """,
                (rid, collection, body, ts),
            )
            cur = conn.execute(
                """
                DELETE FROM telemetry_queue
                WHERE created_seq NOT IN (
                    SELECT created_seq FROM telemetry_queue
                    ORDER BY created_seq DESC
                    LIMIT ?
                )
                """,
                (self.max_rows,),
            )
            if cur.rowcount and cur.rowcount > 0:
                self.dropped_count += int(cur.rowcount)
        return rid

    def peek_batch(self, limit: int = 50) -> List[QueuedRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT record_id, collection, payload_json, collected_at
                FROM telemetry_queue
                ORDER BY created_seq ASC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [
            QueuedRecord(
                record_id=r[0],
                collection=r[1],
                payload=json.loads(r[2]),
                collected_at=r[3],
            )
            for r in rows
        ]

    def delete_batch(self, record_ids: List[str]) -> None:
        if not record_ids:
            return
        placeholders = ",".join("?" for _ in record_ids)
        with self._connect() as conn:
            conn.execute(
                f"DELETE FROM telemetry_queue WHERE record_id IN ({placeholders})",
                record_ids,
            )

    def count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) FROM telemetry_queue").fetchone()
        return int(row[0]) if row else 0

    def stats(self) -> Dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*), MIN(collected_at) FROM telemetry_queue"
            ).fetchone()
        return {
            "queuedCount": int(row[0]) if row else 0,
            "oldestCollectedAt": row[1] if row else None,
            "droppedCount": self.dropped_count,
        }

    def has_executed_command(self, command_id: str) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT status FROM executed_commands WHERE command_id = ?", (command_id,)
            ).fetchone()
        return row is not None

    def claim_command(self, command_id: str) -> bool:
        """Atomically claims a command lease before execution. Returns False if already claimed."""
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO executed_commands (command_id, status, claimed_at)
                VALUES (?, 'executing', ?)
                """,
                (command_id, now),
            )
            return cur.rowcount == 1

    def record_command_outcome(self, command_id: str, status: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE executed_commands
                SET status = ?, completed_at = ?
                WHERE command_id = ?
                """,
                (status, now, command_id),
            )

    def mark_command_executed(self, command_id: str) -> None:
        if self.claim_command(command_id):
            self.record_command_outcome(command_id, "completed")
