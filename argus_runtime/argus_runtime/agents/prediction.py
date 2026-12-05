from __future__ import annotations

from typing import Any, Dict, List
import numpy as np
from sklearn.linear_model import LinearRegression


class PredictionAgent:
    """Forecasts CPU, memory, disk exhaustion, and latency trends using statistical regression."""

    def analyze_series(
        self,
        resource_id: str,
        metric_name: str,
        values: List[float],
        threshold: float = 90.0,
        step_minutes: float = 5.0,
    ) -> Dict[str, Any]:
        if len(values) < 4:
            return {
                "resourceId": resource_id,
                "metric": metric_name,
                "riskLevel": "low",
                "forecastHorizon": "insufficient_history",
                "confidence": 0.2,
                "evidence": {"sampleCount": len(values), "latest": values[-1] if values else None},
                "recommendation": "Collect at least 4 samples before forecasting.",
            }

        x = np.arange(len(values)).reshape(-1, 1)
        y = np.array(values, dtype=float)
        model = LinearRegression().fit(x, y)
        slope = float(model.coef_[0])
        latest = float(y[-1])
        r2 = float(max(0.0, min(1.0, model.score(x, y))))

        if slope <= 0.05 and latest < threshold:
            risk = "low"
            horizon = "stable"
            rec = f"{metric_name} trend is stable; no preventive action needed."
        else:
            steps_to_threshold = (threshold - latest) / slope if slope > 0.01 else 999.0
            minutes_to_threshold = max(0.0, steps_to_threshold * step_minutes)
            if latest >= threshold or minutes_to_threshold <= 30:
                risk = "high"
                horizon = "<= 30 minutes (trend-based estimate)"
            elif minutes_to_threshold <= 120:
                risk = "medium"
                horizon = "<= 2 hours (trend-based estimate)"
            else:
                risk = "low"
                horizon = "> 2 hours"
            rec = f"Monitor {metric_name} growth (slope={slope:.2f}/step) and review capacity."

        return {
            "resourceId": resource_id,
            "metric": metric_name,
            "riskLevel": risk,
            "forecastHorizon": horizon,
            "confidence": round(0.4 + 0.5 * r2, 2),
            "evidence": {
                "sampleCount": len(values),
                "latest": round(latest, 2),
                "slopePerStep": round(slope, 3),
                "rSquared": round(r2, 3),
                "threshold": threshold,
            },
            "recommendation": rec,
        }
