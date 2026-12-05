# Adaption Labs AI Integration

## Architecture & Data Flow
1. **Frontend / Connection Center**: Sends authenticated requests (`Authorization: Bearer <Firebase ID Token>`) to the trusted `argus_runtime` AI HTTP server (`VITE_ARGUS_AI_RUNTIME_URL`, default `http://127.0.0.1:8787`).
2. **Trusted Runtime (`argus_runtime/argus_runtime/ai/`)**:
   - `ArgusAIService` enforces tenant/device authorization (`actor_org_id == target_org_id`), per-org rate limits, feature toggles, and recursive secret redaction (`redact_context`).
   - `AdaptionProvider` (`AIProvider` implementation) calls Adaption's OpenAI-compatible API (`POST /chat/completions`, `GET /models`) using `ADAPTION_API_KEY`.
   - Prompt-injection guardrails wrap untrusted telemetry/log inputs inside `<untrusted_context>` tags.
   - Incident analyses are deduplicated and marked `advisory_only: true` (AI never executes shell, PowerShell, SQL, or service restarts).

## Environment Variable Setup (`argus_runtime` only)
Never place `ADAPTION_API_KEY` in `frontend/`, `connection-center/`, `src-tauri/`, or `host_agent/`.
```bash
export ADAPTION_API_KEY="your-adaption-api-key"
export ADAPTION_BASE_URL="https://api.prod.adaptionlabs.ai/api/v1"
# Optional: leave blank to auto-discover via GET /models
export ADAPTION_MODEL=""
```

## Starting the Trusted AI Runtime
```bash
python -c "from argus_runtime.ai.http_server import run_ai_server; run_ai_server()"
```
