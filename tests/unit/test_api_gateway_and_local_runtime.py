import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "argus_runtime"))

from argus_runtime.api_gateway import (  # noqa: E402
    CredentialVault,
    SSRFBlockedError,
    sanitize_headers,
    validate_outbound_url,
)
from argus_runtime.service_runner import (  # noqa: E402
    RuntimePaths,
    build_health_report,
    init_runtime_queue,
)


@pytest.mark.parametrize(
    "blocked_url",
    [
        "http://api.github.com/rate_limit",
        "https://localhost/admin",
        "https://127.0.0.1/internal",
        "https://169.254.169.254/latest/meta-data/",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://10.0.0.5/api",
        "https://192.168.1.10/api",
        "https://user:pass@api.github.com/",
        "https://api.github.com:9000/status",
    ],
)
def test_ssrf_blocks_disallowed_targets(blocked_url: str) -> None:
    with pytest.raises(SSRFBlockedError):
        validate_outbound_url(blocked_url, resolve_dns=False)


def test_allowed_domains_enforced() -> None:
    with pytest.raises(SSRFBlockedError):
        validate_outbound_url(
            "https://evil.example.com/hook",
            allowed_domains=["api.github.com"],
            resolve_dns=False,
        )
    parsed = validate_outbound_url(
        "https://api.github.com/rate_limit",
        allowed_domains=["api.github.com"],
        resolve_dns=False,
    )
    assert parsed.hostname == "api.github.com"


def test_credential_vault_and_header_redaction(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEST_ARGUS_API_TOKEN", "secret-token-value")
    vault = CredentialVault()
    resolved = vault.resolve("env:TEST_ARGUS_API_TOKEN")
    assert resolved["header_name"] == "Authorization"
    assert resolved["header_value"] == "Bearer secret-token-value"

    with pytest.raises(ValueError):
        vault.resolve("env:MISSING_ARGUS_VAR_XYZ")

    sanitized = sanitize_headers(
        {
            "Authorization": "Bearer secret-token-value",
            "X-API-Key": "top-secret",
            "Content-Type": "application/json",
        }
    )
    assert sanitized["Authorization"] == "[REDACTED]"
    assert sanitized["X-API-Key"] == "[REDACTED]"
    assert sanitized["Content-Type"] == "application/json"


def test_local_runtime_paths_queue_and_health(tmp_path: Path) -> None:
    paths = RuntimePaths.from_root(tmp_path / "ArgusRuntime")
    paths.ensure_directories()
    init_runtime_queue(paths.queue_db)
    report = build_health_report(paths)
    assert report["deploymentMode"] == "local_service"
    assert report["cloudRunRequired"] is False
    assert report["queueDbExists"] is True
    assert set(report["workers"].keys()) == {
        "prediction",
        "detection",
        "recovery",
        "verification",
    }
