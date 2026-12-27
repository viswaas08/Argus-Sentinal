from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[2]


def test_ci_workflow_triggers_and_no_installer_packaging():
    ci_text = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    ci = yaml.safe_load(ci_text)
    on_cfg = ci.get("on", ci.get(True, {}))
    assert "push" in on_cfg and "main" in on_cfg["push"]["branches"]
    assert "pull_request" in on_cfg and "main" in on_cfg["pull_request"]["branches"]
    assert "pyinstaller" not in ci_text.lower()
    assert "tauri" not in ci_text.lower()


def test_release_workflow_restricted_to_tags_and_dispatch():
    rel_text = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    rel = yaml.safe_load(rel_text)
    on_cfg = rel.get("on", rel.get(True, {}))
    assert "pull_request" not in on_cfg
    assert "workflow_run" not in on_cfg
    assert "workflow_call" not in on_cfg
    assert "branches" not in on_cfg.get("push", {})
    assert "v*" in on_cfg["push"]["tags"]
    assert "workflow_dispatch" in on_cfg
    assert rel["jobs"]["publish-release"]["if"] == "startsWith(github.ref, 'refs/tags/v')"
    assert "cargo build --release -p argus-agent -p argus-helper" in rel_text
    assert "cargo build --release -p argus-agent" in rel_text
