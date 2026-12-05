import json
import pytest

from argus_agent.core.config import AgentConfig
from argus_agent.ipc.server import ALLOWED_IPC_OPERATIONS, LocalIpcRouter, build_default_ipc_router


def test_ipc_rejects_unauthorized_and_non_allowlisted_operations():
    router = LocalIpcRouter("super-secret-ipc-token")
    router.register("get_service_status", lambda _p: {"running": True})

    # Unauthorized token
    r1 = json.loads(
        router.handle_raw(
            json.dumps({"operation": "get_service_status", "auth_token": "wrong-token", "params": {}})
        )
    )
    assert r1["ok"] is False
    assert "Unauthorized" in r1["error"]

    # Non-allowlisted operation (arbitrary shell)
    r2 = json.loads(
        router.handle_raw(
            json.dumps(
                {
                    "operation": "exec_powershell",
                    "auth_token": "super-secret-ipc-token",
                    "params": {"cmd": "whoami"},
                }
            )
        )
    )
    assert r2["ok"] is False
    assert "not permitted" in r2["error"]

    # Cannot even register non-allowlisted operation
    with pytest.raises(ValueError):
        router.register("run_arbitrary_shell", lambda _p: {})


def test_ipc_allows_valid_authenticated_operation():
    router = LocalIpcRouter("super-secret-ipc-token")
    router.register("get_service_status", lambda _p: {"running": True, "version": "1.0.0"})

    res = json.loads(
        router.handle_raw(
            json.dumps(
                {"operation": "get_service_status", "auth_token": "super-secret-ipc-token", "params": {}}
            )
        )
    )
    assert res["ok"] is True
    assert res["data"]["running"] is True
    assert "exec_shell" not in ALLOWED_IPC_OPERATIONS


def test_default_ipc_router_handles_all_allowlisted_ops():
    token = "test-ipc-token-123456"
    router = build_default_ipc_router(AgentConfig(agent_id="ag-1", org_id="org-1"), token)
    for op in ["get_service_status", "get_machine_information", "get_registration_status", "list_integrations", "check_updates"]:
        out = json.loads(router.handle_raw(json.dumps({"operation": op, "auth_token": token, "params": {}})))
        assert out["ok"] is True, f"{op} failed: {out}"
