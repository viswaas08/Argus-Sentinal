# Testing Guide

## Python Test Suite (Unit, Integration, Security)
```bash
.\.venv\Scripts\pytest.exe -v
```
Covers:
- `tests/unit/test_windows_agent.py`
- `tests/unit/test_linux_agent.py`
- `tests/unit/test_installers.py`
- `tests/unit/test_enrollment.py`
- `tests/unit/test_ai_workers_and_orchestrator.py`
- `tests/unit/test_priority_and_gemini.py`
- `tests/unit/test_recovery_policy.py`
- `tests/unit/test_finops.py`
- `tests/integration/test_e2e_pipeline.py`
- `tests/security/test_security_boundaries.py`

## Frontend Test Suite & Build
```bash
cd frontend
npm test
npm run build
```
