from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional


class FinOpsAnalyzer:
    """Analyzes host utilization and generates evidence-backed optimization recommendations."""

    def analyze_host(
        self,
        resource_id: str,
        cpu_samples: List[float],
        mem_samples: List[float],
        allocated_cores: int,
        allocated_ram_gb: float,
        pricing_per_core_month: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        if not cpu_samples or not mem_samples:
            return []

        avg_cpu = sum(cpu_samples) / len(cpu_samples)
        avg_mem = sum(mem_samples) / len(mem_samples)
        now_iso = datetime.now(timezone.utc).isoformat()
        recs: List[Dict[str, Any]] = []

        if avg_cpu < 15.0 and allocated_cores >= 4:
            proposed_cores = max(2, allocated_cores // 2)
            if pricing_per_core_month is not None:
                savings = round((allocated_cores - proposed_cores) * pricing_per_core_month, 2)
                impact = f"Estimated ${savings}/month based on configured pricing source"
                impact_type = "financial_savings"
            else:
                impact = f"Reclaim {allocated_cores - proposed_cores} vCPU cores (no pricing source configured)"
                impact_type = "resource_efficiency"

            recs.append(
                {
                    "resourceId": resource_id,
                    "allocation": f"{allocated_cores} vCPU / {allocated_ram_gb} GB RAM",
                    "observedUtilization": f"Avg CPU {avg_cpu:.1f}% across {len(cpu_samples)} samples",
                    "proposedChange": f"Right-size compute from {allocated_cores} to {proposed_cores} vCPU",
                    "risk": "low",
                    "confidence": 0.85 if len(cpu_samples) >= 10 else 0.65,
                    "estimatedImpact": impact,
                    "impactType": impact_type,
                    "requiresApproval": True,
                    "status": "pending_approval",
                    "createdAt": now_iso,
                }
            )

        if avg_mem < 20.0 and allocated_ram_gb >= 8.0:
            proposed_ram = max(4.0, allocated_ram_gb / 2.0)
            recs.append(
                {
                    "resourceId": resource_id,
                    "allocation": f"{allocated_cores} vCPU / {allocated_ram_gb} GB RAM",
                    "observedUtilization": f"Avg Memory {avg_mem:.1f}% across {len(mem_samples)} samples",
                    "proposedChange": f"Reduce memory allocation from {allocated_ram_gb} GB to {proposed_ram} GB",
                    "risk": "medium",
                    "confidence": 0.80 if len(mem_samples) >= 10 else 0.60,
                    "estimatedImpact": f"Reclaim {allocated_ram_gb - proposed_ram:.1f} GB RAM capacity",
                    "impactType": "resource_efficiency",
                    "requiresApproval": True,
                    "status": "pending_approval",
                    "createdAt": now_iso,
                }
            )

        return recs
