# Argus AI Agents

Argus Sentinel runs four logical AI workers inside the always-on Python `argus_runtime`:
1. **Prediction Agent:** Linear regression trend analysis for CPU, memory, disk exhaustion, and latency. Never fabricates unsupported failure timestamps.
2. **Detection Agent:** Static threshold + Scikit-learn `IsolationForest` anomaly detection with deterministic SHA-256 incident deduplication.
3. **Recovery Agent:** Generates structured, allowlisted remediation proposals requiring human approval.
4. **Verification Agent:** Independently verifies service, application, and database state post-recovery (`recovered`, `partially_recovered`, `recovery_failed`, `verification_timeout`).
