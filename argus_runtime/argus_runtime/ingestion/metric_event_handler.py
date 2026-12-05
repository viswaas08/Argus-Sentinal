from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from argus_runtime.agents.verification import VerificationAgent
from argus_runtime.ai.pipeline import IntelligentOpsPipeline
from argus_runtime.ingestion.host_state_store import HostStateStore
from argus_runtime.ingestion.telemetry_normalizer import TelemetryValidationError, normalize_metric_payload
from argus_runtime.storage.firestore_repo import FirestoreRepository

MAX_EVENT_ATTEMPTS = 3


class MetricEventHandler:
    """Idempotent Firestore metric event processor driving Detection -> Adaption -> Recovery Plans."""

    def __init__(
        self,
        repo: FirestoreRepository,
        pipeline: IntelligentOpsPipeline,
        state_store: Optional[HostStateStore] = None,
        worker_id: Optional[str] = None,
    ) -> None:
        self.repo = repo
        self.pipeline = pipeline
        self.state_store = state_store or HostStateStore()
        self.worker_id = worker_id or f"worker-{uuid.uuid4().hex[:8]}"
        self.verifier = VerificationAgent()

    def handle_metric_event(
        self,
        org_id: str,
        metric_id: str,
        payload: Dict[str, Any],
        event_id: str = "",
        correlation_id: str = "",
        now: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        corr = correlation_id or f"evt-{uuid.uuid4().hex[:12]}"
        if payload.get("synthetic") and not payload.get("allowSyntheticTest"):
            return {"status": "ignored", "reason": "Synthetic metric ignored", "correlationId": corr}

        event_key = event_id or f"{org_id}_{payload.get('agentId', 'unknown')}_{metric_id}"
        claimed, lease_rec = self.repo.claim_processing_event(org_id, event_key, self.worker_id)
        if not claimed:
            return {
                "status": "duplicate_skipped",
                "eventKey": event_key,
                "existingState": lease_rec.get("state"),
                "correlationId": corr,
            }

        attempts = int(lease_rec.get("attemptCount", 1))
        try:
            self.repo.update_processing_event(org_id, event_key, {"state": "normalizing", "correlationId": corr})
            normalized = normalize_metric_payload(org_id, metric_id, payload)
            agent_id = normalized["agentId"]

            agent_doc = self.repo.get_agent(org_id, agent_id)
            if not agent_doc or agent_doc.get("status") == "revoked" or agent_doc.get("orgId") != org_id:
                raise TelemetryValidationError(f"Agent '{agent_id}' is unregistered or revoked in org '{org_id}'")

            snapshot = self.state_store.merge(normalized, now=now)
            host_os = normalized.get("os") or str(agent_doc.get("os", "windows"))

            self.repo.update_processing_event(org_id, event_key, {"state": "detecting"})
            # Sync org AI enablement from trusted org settings
            org_ai = self.repo.get_org_ai_settings(org_id)
            prev_enabled = self.pipeline.ai.settings.enabled
            prev_inc_enabled = self.pipeline.ai.settings.incident_analysis_enabled
            self.pipeline.ai.settings.enabled = bool(org_ai.get("enabled", True))
            self.pipeline.ai.settings.incident_analysis_enabled = bool(org_ai.get("incident_analysis_enabled", True))

            try:
                self.repo.update_processing_event(org_id, event_key, {"state": "analyzing"})
                # Trusted backend worker principal (matches org_id for tenant-scoped processing)
                results = self.pipeline.process_telemetry(
                    actor_uid="service:argus-worker",
                    actor_org_id=org_id,
                    org_id=org_id,
                    host_id=agent_id,
                    host_os=host_os,
                    telemetry=snapshot,
                )
            finally:
                self.pipeline.ai.settings.enabled = prev_enabled
                self.pipeline.ai.settings.incident_analysis_enabled = prev_inc_enabled

            self.repo.update_processing_event(org_id, event_key, {"state": "persisting"})
            persisted: list[Dict[str, str]] = []
            for item in results:
                inc = dict(item["incident"])
                inc["correlationId"] = corr
                inc["sourceMetricId"] = metric_id
                inc["detectionEngine"] = "DetectionAgent-v1"

                ai_analysis = item.get("aiAnalysis")
                if ai_analysis is not None:
                    ai_analysis = {
                        **ai_analysis,
                        "provider": "adaption",
                        "model": self.pipeline.ai.settings.configured_model or getattr(self.pipeline.ai.provider, "_active_model", "adaption"),
                        "analysisStatus": "completed",
                        "correlationId": corr,
                    }
                elif item.get("aiError"):
                    ai_analysis = {
                        "incident_summary": f"Deterministic detection only ({inc.get('anomalyType')}); AI analysis unavailable.",
                        "severity": inc.get("severity", "medium"),
                        "probable_root_cause": "Pending AI analysis",
                        "confirmed_facts": [f"Target {inc.get('target')} triggered {inc.get('anomalyType')}"],
                        "ai_hypotheses": [],
                        "supporting_evidence": [],
                        "confidence_level": 0.0,
                        "recommended_investigation_steps": ["Inspect host telemetry and logs"],
                        "recommended_remediation": item["recoveryPlan"]["action"],
                        "related_references": [],
                        "provider": "adaption",
                        "analysisStatus": "disabled" if not org_ai.get("enabled", True) else "unavailable",
                        "error": str(item["aiError"])[:300],
                        "correlationId": corr,
                    }

                ids = self.repo.persist_detection_bundle(
                    org_id=org_id,
                    incident=inc,
                    ai_analysis=ai_analysis,
                    recovery_plan=item["recoveryPlan"],
                    recovery_analysis=item.get("recoveryAnalysis"),
                )
                persisted.append(ids)

            self.repo.update_processing_event(
                org_id,
                event_key,
                {"state": "completed", "persistedCount": len(persisted)},
            )
            return {
                "status": "completed",
                "eventKey": event_key,
                "correlationId": corr,
                "persisted": persisted,
            }

        except TelemetryValidationError as exc:
            self.repo.save_dead_letter(
                org_id,
                event_key,
                {"reason": str(exc), "errorCategory": "validation_error", "correlationId": corr},
            )
            self.repo.update_processing_event(
                org_id, event_key, {"state": "dead_letter", "lastErrorCategory": "validation_error"}
            )
            return {"status": "dead_letter", "reason": str(exc), "correlationId": corr}

        except Exception as exc:
            if attempts >= MAX_EVENT_ATTEMPTS:
                self.repo.save_dead_letter(
                    org_id,
                    event_key,
                    {"reason": str(exc), "errorCategory": "max_retries_exceeded", "correlationId": corr},
                )
                self.repo.update_processing_event(
                    org_id, event_key, {"state": "dead_letter", "lastErrorCategory": "max_retries_exceeded"}
                )
                return {"status": "dead_letter", "reason": str(exc), "correlationId": corr}

            self.repo.update_processing_event(
                org_id, event_key, {"state": "retryable_failure", "lastErrorCategory": type(exc).__name__}
            )
            raise

    def verify_command_execution(
        self,
        org_id: str,
        agent_id: str,
        plan_id: str,
        incident_id: str,
        command_id: str,
        target: str,
        executed_at_iso: str,
        before_telemetry: Dict[str, Any],
        timed_out: bool = False,
        correlation_id: str = "",
    ) -> Dict[str, Any]:
        corr = correlation_id or f"ver-{uuid.uuid4().hex[:10]}"
        latest = self.repo.get_latest_metric_for_agent(org_id, agent_id)
        if timed_out:
            ver = self.verifier.verify(target, before_telemetry, None, timed_out=True)
            return self.repo.record_verification_result(org_id, plan_id, incident_id, command_id, ver, corr)

        if not latest or str(latest.get("timestamp", "")) <= executed_at_iso:
            return {
                "status": "verification_pending",
                "reason": "Waiting for telemetry collected after command execution",
                "correlationId": corr,
            }

        ver = self.verifier.verify(target, before_telemetry, latest, timed_out=False)
        return self.repo.record_verification_result(org_id, plan_id, incident_id, command_id, ver, corr)
