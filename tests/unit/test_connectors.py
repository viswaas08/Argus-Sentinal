import asyncio
from pathlib import Path

from argus_agent.connectors.builtin_connectors import (
    BrowserConnector,
    LogFileConnector,
    SnmpConnector,
    build_default_registry,
    recommend_connectors,
)
from argus_agent.connectors.docker_connector import DockerConnector


def test_connector_registry_contains_all_nine_connectors():
    reg = build_default_registry()
    assert len(reg.list_all()) == 9
    assert recommend_connectors("docker_api") == ["docker", "http"]


def test_docker_connector_rejects_unauthenticated_tcp_2375():
    dc = DockerConnector()
    res = asyncio.run(dc.validate_configuration({"endpoint": "tcp://127.0.0.1:2375"}))
    assert res["valid"] is False


def test_log_connector_redacts_secrets(tmp_path: Path):
    log_file = tmp_path / "app.log"
    log_file.write_text("INFO started\nERROR password=supersecret123\n", encoding="utf-8")
    lc = LogFileConnector()
    out = asyncio.run(lc.collect({"path": str(log_file)}))
    assert "supersecret123" not in out["lines"][1]
    assert "[REDACTED]" in out["lines"][1]


def test_browser_and_snmp_security_boundaries():
    bc = BrowserConnector()
    assert asyncio.run(bc.validate_configuration({"url": "file:///etc/passwd"}))["valid"] is False
    assert (
        asyncio.run(
            bc.validate_configuration(
                {"url": "https://evil.com", "allowedOrigins": ["https://app.example.com"]}
            )
        )["valid"]
        is False
    )

    sc = SnmpConnector()
    assert asyncio.run(sc.validate_configuration({"host": "10.0.0.1", "oids": ["1.3.6.1.9.9.9"]}))["valid"] is False
