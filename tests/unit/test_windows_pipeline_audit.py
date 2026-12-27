from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from scripts.build_release_manifest import generate_manifest, min_compatible_version
from scripts.sync_version import SEMVER_RE, check_versions, read_authoritative_version

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_version_sync_matches_authoritative_version():
    ver = read_authoritative_version(REPO_ROOT)
    assert SEMVER_RE.match(ver)
    assert check_versions(REPO_ROOT, tag=f"v{ver}") == []


def test_version_sync_detects_tag_mismatch():
    errors = check_versions(REPO_ROOT, tag="refs/tags/v9.9.9")
    assert any("Git tag mismatch" in e for e in errors)


def test_manifest_uses_dynamic_version_and_minor_compatibility_policy(tmp_path: Path):
    artifact = tmp_path / "Argus-Sentinel-Desktop-Setup-1.2.4-windows-x64.exe"
    artifact.write_bytes(b"binary-payload")
    out = tmp_path / "manifest.json"
    manifest = generate_manifest("1.2.4", [artifact], out)
    assert manifest["version"] == "1.2.4"
    assert manifest["minCompatibleAgentVersion"] == "1.2.0"
    assert min_compatible_version("v2.5.1") == "2.5.0"


def test_legacy_inno_setup_script_is_deprecated_and_not_advertised():
    iss = (REPO_ROOT / "installers" / "windows" / "ArgusAgentSetup.iss").read_text(encoding="utf-8")
    assert "DEPRECATED" in iss
    assert "GetEnrollmentCode" not in iss

    for doc_rel in ("docs/windows-agent-installation.md", "docs/deployment.md", "README.md"):
        text = (REPO_ROOT / doc_rel).read_text(encoding="utf-8")
        assert "ArgusAgentSetup" not in text, f"Legacy ArgusAgentSetup still referenced in {doc_rel}"


def test_release_workflow_has_version_preflight_and_windows_ci_integration():
    wf = (REPO_ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    assert "version-preflight:" in wf
    assert "windows-install-integration:" in wf
    assert "cargo test --workspace" in wf
    assert "Argus-Sentinel-Desktop-Setup-$ver-windows-x64.exe" in wf
    assert "Argus-Sentinel-Standalone-HostAgent-$ver-windows-x64.exe" in wf
    assert "sc.exe delete ArgusHostAgent" in wf


@pytest.mark.skipif(sys.platform != "win32", reason="Requires Windows PowerShell 5.1")
def test_powershell_51_sc_create_argument_line_and_exit_code(tmp_path: Path):
    script_path = REPO_ROOT / "installers" / "windows" / "install-argus.ps1"
    ps_text = script_path.read_text(encoding="utf-8")

    # Extract Build-ScCreateArgumentLine and Write-ResultAndExit from install-argus.ps1
    # by dot-sourcing only the function definitions in a clean PowerShell 5.1 process.
    result_file = tmp_path / "result.json"
    harness = tmp_path / "harness.ps1"
    harness.write_text(
        "\n".join(
            [
                "$ErrorActionPreference = 'Stop'",
                "$scriptPath = '" + str(script_path).replace("'", "''") + "'",
                "$ast = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$null)",
                "$funcs = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and ($n.Name -in @('Build-ScCreateArgumentLine', 'Write-ResultAndExit')) }, $true)",
                "foreach ($f in $funcs) { Invoke-Expression $f.Extent.Text }",
                "$line = Build-ScCreateArgumentLine -Action 'create' -ServiceName 'ArgusHostAgent' -BinaryPath 'C:\\Program Files\\ArgusSentinel\\argus-agent.exe'",
                "Write-Output \"ARGLINE:$line\"",
                "$utf8NoBom = [System.Text.UTF8Encoding]::new($false)",
                "$CorrelationId = 'corr-ps-test'",
                "$installerLog = 'C:\\ProgramData\\ArgusSentinel\\logs\\installer.log'",
                "$exePath = 'C:\\Program Files\\ArgusSentinel\\argus-agent.exe'",
                "$lastStdout = ''",
                "$lastStderr = ''",
                f"$ResultJsonPath = '{str(result_file).replace(chr(39), chr(39)*2)}'",
                "Write-ResultAndExit -ExitCode 42 -Success $false -Stage 'register_service' -ErrorCode '1639' -Message 'sc failed'",
            ]
        ),
        encoding="utf-8",
    )

    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(harness)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 42, f"Expected exit code 42, got {proc.returncode}; stderr={proc.stderr}"
    assert (
        'ARGLINE:create ArgusHostAgent binPath= "\\"C:\\Program Files\\ArgusSentinel\\argus-agent.exe\\" --service-run" start= auto obj= "NT AUTHORITY\\LocalService" DisplayName= "Argus Sentinel Host Agent"'
        in proc.stdout
    )
    payload = json.loads(result_file.read_text(encoding="utf-8-sig"))
    assert payload["ok"] is False
    assert payload["failedStage"] == "register_service"
    assert payload["windowsErrorCode"] == "1639"
    assert payload["correlationId"] == "corr-ps-test"


def test_pyproject_entrypoint_and_firebase_env_validator(tmp_path: Path):
    from scripts.validate_firebase_env import validate_app_env, validate_built_dist

    cargo_toml = (REPO_ROOT / "agent" / "Cargo.toml").read_text(encoding="utf-8")
    assert 'name = "argus-agent"' in cargo_toml
    assert (REPO_ROOT / "connection-center" / ".env.example").is_file()

    app = tmp_path / "cc"
    app.mkdir()
    assert "VITE_FIREBASE_API_KEY" in validate_app_env(app, environ={})
    (app / "dist" / "assets").mkdir(parents=True)
    (app / "dist" / "assets" / "index.js").write_text('const c={apiKey:"",projectId:""};', encoding="utf-8")
    errs = validate_built_dist(app / "dist")
    assert len(errs) == 2


def test_firestore_rules_lock_down_client_writes_and_scope_staff():
    rules = (REPO_ROOT / "firebase" / "firestore.rules").read_text(encoding="utf-8")
    assert "function canReadAgent(orgId, agentId)" in rules
    assert "allow create, update, delete: if false;" in rules


@pytest.mark.skipif(sys.platform != "win32", reason="Requires Windows PowerShell 5.1")
def test_powershell_51_installer_parses_cleanly_and_handles_catch_block(tmp_path: Path):
    script_path = REPO_ROOT / "installers" / "windows" / "install-argus.ps1"
    result_file = tmp_path / "fail-result.json"
    # Parse with PS 5.1 AST parser and simulate catch-block execution with a missing exePath
    harness = tmp_path / "catch-harness.ps1"
    harness.write_text(
        "\n".join(
            [
                "$ErrorActionPreference = 'Stop'",
                "$scriptPath = '" + str(script_path).replace("'", "''") + "'",
                "$errors = $null",
                "$null = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$errors)",
                "if ($errors -and $errors.Count -gt 0) { throw \"Parse errors: $($errors | Out-String)\" }",
                "$ast = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$null)",
                "$funcs = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and ($n.Name -eq 'Write-ResultAndExit') }, $true)",
                "foreach ($f in $funcs) { Invoke-Expression $f.Extent.Text }",
                "$utf8NoBom = [System.Text.UTF8Encoding]::new($false)",
                "$CorrelationId = 'corr-catch-51'",
                f"$installerLog = '{str(tmp_path / 'installer.log').replace(chr(39), chr(39)*2)}'",
                "$exePath = 'C:\\NonExistent Path\\argus-agent.exe'",
                "$lastStdout = 'out'",
                "$lastStderr = 'err'",
                "$lastExitCode = 1639",
                "$currentStage = 'register_service'",
                f"$ResultJsonPath = '{str(result_file).replace(chr(39), chr(39)*2)}'",
                "try { throw 'Simulated sc failure' } catch {",
                "  $errMsg = $_.Exception.Message",
                "  $exitInt = 1639",
                "  $actualBinPath = ''",
                "  try { if (Test-Path $exePath) { $actualBinPath = $exePath } } catch {}",
                "  Write-ResultAndExit -ExitCode $exitInt -Success $false -Stage $currentStage -ErrorCode \"$exitInt\" -Message $errMsg -ActualBinaryPath $actualBinPath -ServiceRegistered $false -ServiceRunning $false",
                "}",
            ]
        ),
        encoding="utf-8",
    )
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(harness)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 1639, proc.stderr
    payload = json.loads(result_file.read_text(encoding="utf-8-sig"))
    assert payload["ok"] is False
    assert payload["failedStage"] == "register_service"
    assert payload["powershellExitCode"] == 1639
    assert payload["actualPath"] == ""
