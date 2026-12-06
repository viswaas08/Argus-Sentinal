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


def test_ipc_length_prefix_framing_partial_reads_and_bounds():
    import io
    from argus_agent.ipc.server import MAX_IPC_FRAME_BYTES, encode_ipc_frame, read_ipc_frame

    msg = '{"protocolVersion":"1.0","requestId":"r1","operation":"get_service_status","auth_token":"12345678"}'
    framed = encode_ipc_frame(msg)
    # Simulate partial chunked reader reading 1 byte at a time
    stream2 = io.BytesIO(framed)

    def _chunked(n: int) -> bytes:
        out = bytearray()
        while len(out) < n:
            b = stream2.read(1)
            if not b:
                break
            out.extend(b)
        return bytes(out)

    assert read_ipc_frame(_chunked).decode("utf-8") == msg

    with pytest.raises(ValueError):
        encode_ipc_frame("x" * (MAX_IPC_FRAME_BYTES + 1))


def test_ipc_rejects_unsupported_protocol_version_and_echoes_request_id():
    token = "test-ipc-token-123456"
    router = LocalIpcRouter(token)
    router.register("get_service_status", lambda _p: {"running": True})

    bad = json.loads(
        router.handle_raw(
            json.dumps(
                {
                    "protocolVersion": "2.0",
                    "requestId": "req-99",
                    "correlationId": "corr-99",
                    "operation": "get_service_status",
                    "auth_token": token,
                    "params": {},
                }
            )
        )
    )
    assert bad["ok"] is False
    assert bad["requestId"] == "req-99"
    assert "Unsupported protocol version" in bad["error"]

    good = json.loads(
        router.handle_raw(
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "requestId": "req-100",
                    "correlationId": "corr-100",
                    "operation": "get_service_status",
                    "auth_token": token,
                    "params": {},
                }
            )
        )
    )
    assert good["ok"] is True
    assert good["protocolVersion"] == "1.0"
    assert good["requestId"] == "req-100"
    assert good["correlationId"] == "corr-100"


def test_connect_named_pipe_overlapped_treats_error_pipe_connected_as_success():
    from argus_agent.ipc.server import ERROR_PIPE_CONNECTED, _connect_named_pipe_overlapped

    class FakePyWinError(Exception):
        def __init__(self, winerror: int) -> None:
            self.winerror = winerror

    class FakePyWinTypes:
        error = FakePyWinError

    class FakeWin32Pipe:
        @staticmethod
        def ConnectNamedPipe(_h, _ov):
            raise FakePyWinError(ERROR_PIPE_CONNECTED)

    class FakeWin32Event:
        WAIT_OBJECT_0 = 0

        @staticmethod
        def ResetEvent(_ev):
            return None

        @staticmethod
        def WaitForSingleObject(_ev, _ms):
            return 0

    class FakeWin32File:
        @staticmethod
        def CancelIo(_h):
            return None

    class FakeOv:
        hEvent = 1

    assert (
        _connect_named_pipe_overlapped(
            1, FakeOv(), lambda: False, FakeWin32Pipe, FakeWin32Event, FakeWin32File, FakePyWinTypes
        )
        is True
    )


def test_read_pipe_exact_chunked_waits_for_event_when_readfile_returns_io_pending():
    from argus_agent.ipc.server import ERROR_IO_PENDING, _read_pipe_exact_chunked

    events = []

    class FakeOv:
        hEvent = 42

    class FakePyWinTypes:
        error = OSError
        OVERLAPPED = FakeOv

    class FakeWin32Event:
        WAIT_OBJECT_0 = 0

        @staticmethod
        def CreateEvent(_a, _b, _c, _d):
            return 42

        @staticmethod
        def WaitForSingleObject(ev, _ms):
            events.append(("wait", ev))
            return 0

    class FakeWin32File:
        @staticmethod
        def AllocateReadBuffer(n):
            return bytearray(n)

        @staticmethod
        def ReadFile(_h, buf, _ov):
            buf[:4] = b"test"
            return ERROR_IO_PENDING, buf

        @staticmethod
        def GetOverlappedResult(_h, _ov, bwait):
            events.append(("result", bwait))
            return 4

        @staticmethod
        def CloseHandle(_h):
            events.append(("close", _h))

    out = _read_pipe_exact_chunked(1, 4, 2.0, FakeWin32File, FakeWin32Event, FakePyWinTypes)
    assert out == b"test"
    assert events[0] == ("wait", 42)
    assert events[1] == ("result", False)
