from __future__ import annotations

import os
from typing import Any, Dict
import requests


class GeminiInvestigator:
    """Runtime-only incident explanation service. Never runs in frontend or host agents."""

    def __init__(self, api_key: str | None = None, model: str = "gemini-2.0-flash") -> None:
        self.api_key = api_key or os.environ.get("GEMINI_API_KEY", "")
        self.model = model

    def investigate(self, incident: Dict[str, Any]) -> Dict[str, Any]:
        evidence = incident.get("evidence", {})
        anomaly_type = incident.get("anomalyType", "unknown")
        target = incident.get("target", "unknown")

        if not self.api_key:
            return {
                "summary": (
                    f"Detected {anomaly_type} on {target}. "
                    f"Evidence keys: {', '.join(evidence.keys()) or 'none'}."
                ),
                "source": "deterministic_evidence_summary",
                "canOverridePriority": False,
            }

        prompt = (
            "Summarize the root cause of this infrastructure incident based ONLY on the "
            "provided telemetry evidence. Do not output shell commands.\n"
            f"Anomaly: {anomaly_type}\nTarget: {target}\nEvidence: {evidence}"
        )
        try:
            resp = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent?key={self.api_key}",
                json={"contents": [{"parts": [{"text": prompt}]}]},
                timeout=15,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            return {
                "summary": text.strip(),
                "source": "gemini",
                "canOverridePriority": False,
            }
        except Exception as exc:
            return {
                "summary": f"Detected {anomaly_type} on {target} (Gemini unavailable: {type(exc).__name__}).",
                "source": "deterministic_fallback",
                "canOverridePriority": False,
            }
