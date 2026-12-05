# Argus Orchestrator

`ArgusOrchestrator` runs independent AsyncIO worker loops with:
- Bounded per-worker `asyncio.Queue`s.
- Separate error boundaries so one worker failure never crashes the runtime.
- Idempotency key deduplication and task expiration checks.
- Exponential backoff with jitter and dead-letter tracking.
- Real worker heartbeats (`WorkerHeartbeat`) emitted from active loops.
