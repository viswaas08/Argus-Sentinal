import asyncio
from datetime import datetime, timedelta, timezone
import pytest

from argus_runtime.agents.detection import DetectionAgent
from argus_runtime.agents.prediction import PredictionAgent
from argus_runtime.agents.recovery import RecoveryAgent
from argus_runtime.agents.verification import VerificationAgent
from argus_runtime.contracts import WorkerTask
from argus_runtime.orchestrator import ArgusOrchestrator


def test_prediction_agent_forecasts_upward_trend():
    agent = PredictionAgent()
    res = agent.analyze_series("host-1", "cpu", [55.0, 65.0, 75.0, 85.0], threshold=90.0)
    assert res["riskLevel"] == "high"
    assert res["confidence"] > 0.5


def test_detection_agent_detects_service_failure_and_isolation_forest():
    agent = DetectionAgent()
    anomalies = agent.detect(
        "org-1",
        "ag-1",
        {
            "cpu": {"totalPercent": 20.0},
            "memory": {"percent": 40.0},
            "services": [{"name": "nginx.service", "state": "failed"}],
        },
    )
    assert len(anomalies) == 1
    assert anomalies[0]["anomalyType"] == "service_failure"

    # Deduplication key is deterministic
    k1 = agent.deduplication_key("org-1", "ag-1", "service_failure", "nginx.service")
    k2 = agent.deduplication_key("org-1", "ag-1", "service_failure", "nginx.service")
    assert k1 == k2


def test_recovery_and_verification_agents():
    rec = RecoveryAgent()
    plan = rec.propose_plan(
        {"id": "inc-1", "orgId": "org-1", "hostId": "ag-1", "anomalyType": "service_failure", "target": "Spooler"},
        host_os="Windows",
    )
    assert plan["action"] == "restart_windows_service"
    assert plan["requiresHumanApproval"] is True

    ver = VerificationAgent()
    ok = ver.verify("Spooler", {"services": [{"name": "Spooler", "state": "stopped"}]}, {"services": [{"name": "Spooler", "state": "running"}]})
    assert ok["outcome"] == "recovered"
    timeout_res = ver.verify("Spooler", {}, None, timed_out=True)
    assert timeout_res["outcome"] == "verification_timeout"


def test_orchestrator_concurrency_crash_isolation_and_dedup():
    async def _run():
        orch = ArgusOrchestrator()

        async def ok_handler(task: WorkerTask):
            return {"ok": True, "taskId": task.task_id}

        async def crashing_handler(task: WorkerTask):
            raise RuntimeError("simulated worker crash")

        orch.register_handler("prediction", ok_handler)
        orch.register_handler("detection", crashing_handler)

        await orch.start()
        t1 = WorkerTask(task_id="t1", idempotency_key="k1", org_id="org-1", worker_type="prediction", payload={})
        t1_dup = WorkerTask(task_id="t1-dup", idempotency_key="k1", org_id="org-1", worker_type="prediction", payload={})
        t2 = WorkerTask(task_id="t2", idempotency_key="k2", org_id="org-1", worker_type="detection", payload={}, max_attempts=2)
        t_exp = WorkerTask(
            task_id="t-exp",
            idempotency_key="k-exp",
            org_id="org-1",
            worker_type="prediction",
            payload={},
            expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        )

        assert await orch.submit_task(t1) is True
        assert await orch.submit_task(t1_dup) is False  # Duplicate rejected
        assert await orch.submit_task(t2) is True
        assert await orch.submit_task(t_exp) is False  # Expired rejected

        await asyncio.sleep(0.5)
        await orch.stop()

        assert orch.heartbeats["prediction"].completed_tasks == 1
        assert orch.heartbeats["detection"].failed_tasks >= 2
        assert any(dl.task_id == "t2" for dl in orch.dead_letters)

    asyncio.run(_run())
