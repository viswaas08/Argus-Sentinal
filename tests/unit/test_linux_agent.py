from unittest.mock import MagicMock, patch
from argus_agent.linux.linux_services import (
    execute_systemd_service_action,
    parse_systemctl_list_units,
)


def test_parse_systemctl_list_units():
    sample = (
        "nginx.service loaded active running A high performance web server\n"
        "postgresql.service loaded failed failed PostgreSQL RDBMS\n"
    )
    all_units = parse_systemctl_list_units(sample)
    assert len(all_units) == 2
    assert all_units[0]["name"] == "nginx.service"
    assert all_units[0]["state"] == "active"
    assert all_units[1]["state"] == "failed"

    filtered = parse_systemctl_list_units(sample, filter_names=["nginx"])
    assert len(filtered) == 1
    assert filtered[0]["name"] == "nginx.service"


def test_execute_systemd_service_action_uses_scoped_sudo_no_shell():
    mock_proc = MagicMock(returncode=0, stdout="", stderr="")
    with patch("argus_agent.linux.linux_services.platform.system", return_value="Linux"), patch(
        "argus_agent.linux.linux_services.subprocess.run", return_value=mock_proc
    ) as mock_run:
        res = execute_systemd_service_action("restart_systemd_service", "nginx.service")
        assert res["ok"] is True
        mock_run.assert_called_once()
        args, kwargs = mock_run.call_args
        assert args[0] == ["sudo", "-n", "systemctl", "restart", "nginx.service"]
        assert kwargs.get("shell") is False
