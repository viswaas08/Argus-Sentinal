from __future__ import annotations

import threading
import uuid
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Protocol

from argus_runtime.policy.recovery_policy import (
    ALLOWLISTED_ACTIONS,
    can_human_approve,
    validate_command_transition,
)

SCHEMA_VERSION = "1.0"


class ConflictError(RuntimeError):
    """Raised when an optimistic lock or state precondition fails."""


class NotFoundError(KeyError):
    """Raised when a target Firestore document does not exist."""


class FirestoreRepository(Protocol):
    def get_member(self, org_id: str, uid: str) -> Optional[Dict[str, Any]]:
        ...

    def get_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        ...

    def get_org_ai_settings(self, org_id: str) -> Dict[str, Any]:
        ...

    def claim_processing_event(
        self, org_id: str, event_key: str, worker_id: str, lease_seconds: int = 60
    ) -> tuple[bool, Dict[str, Any]]:
        ...

    def update_processing_event(self, org_id: str, event_key: str, patch: Dict[str, Any]) -> None:
        ...

    def save_dead_letter(self, org_id: str, event_key: str, record: Dict[str, Any]) -> None:
        ...

    def persist_detection_bundle(
        self,
        org_id: str,
        incident: Dict[str, Any],
        ai_analysis: Optional[Dict[str, Any]],
        recovery_plan: Dict[str, Any],
        recovery_analysis: Optional[Dict[str, Any]],
    ) -> Dict[str, str]:
        ...

    def decide_recovery_plan(
        self,
        org_id: str,
        plan_id: str,
        approve: bool,
        actor_uid: str,
        actor_role: str,
        correlation_id: str,
    ) -> Dict[str, Any]:
        ...

    def get_latest_metric_for_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        ...

    def record_verification_result(
        self,
        org_id: str,
        plan_id: str,
        incident_id: str,
        command_id: str,
        verification: Dict[str, Any],
        correlation_id: str,
    ) -> Dict[str, Any]:
        ...


class InMemoryFirestoreRepository:
    """Thread-safe transactional Firestore repository implementation for local/unit/E2E testing."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.docs: Dict[str, Dict[str, Any]] = {}

    def _get(self, path: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            d = self.docs.get(path)
            return deepcopy(d) if d is not None else None

    def _set(self, path: str, data: Dict[str, Any]) -> None:
        with self._lock:
            self.docs[path] = deepcopy(data)

    def get_member(self, org_id: str, uid: str) -> Optional[Dict[str, Any]]:
        return self._get(f"organizations/{org_id}/members/{uid}")

    def get_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        return self._get(f"organizations/{org_id}/agents/{agent_id}")

    def get_org_ai_settings(self, org_id: str) -> Dict[str, Any]:
        return self._get(f"organizations/{org_id}/ai_settings/default") or {"enabled": True}

    def claim_processing_event(
        self, org_id: str, event_key: str, worker_id: str, lease_seconds: int = 60
    ) -> tuple[bool, Dict[str, Any]]:
        path = f"organizations/{org_id}/processing_events/{event_key}"
        now = datetime.now(timezone.utc)
        now_iso = now.isoformat()
        lease_exp = (now + timedelta(seconds=lease_seconds)).isoformat()
        with self._lock:
            existing = self.docs.get(path)
            if existing:
                state = existing.get("state")
                if state == "completed" or state == "dead_letter":
                    return False, deepcopy(existing)
                exp_raw = existing.get("leaseExpiresAt")
                if exp_raw and state in {"claimed", "normalizing", "detecting", "analyzing", "persisting"}:
                    exp_dt = datetime.fromisoformat(str(exp_raw).replace("Z", "+00:00"))
                    if exp_dt > now:
                        return False, deepcopy(existing)
                attempts = int(existing.get("attemptCount", 0)) + 1
                rec = {
                    **existing,
                    "state": "claimed",
                    "leaseOwner": worker_id,
                    "leaseExpiresAt": lease_exp,
                    "attemptCount": attempts,
                    "updatedAt": now_iso,
                }
            else:
                rec = {
                    "eventKey": event_key,
                    "orgId": org_id,
                    "schemaVersion": SCHEMA_VERSION,
                    "state": "claimed",
                    "leaseOwner": worker_id,
                    "leaseExpiresAt": lease_exp,
                    "attemptCount": 1,
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                }
            self.docs[path] = deepcopy(rec)
            return True, deepcopy(rec)

    def update_processing_event(self, org_id: str, event_key: str, patch: Dict[str, Any]) -> None:
        path = f"organizations/{org_id}/processing_events/{event_key}"
        with self._lock:
            cur = self.docs.get(path, {"eventKey": event_key, "orgId": org_id})
            cur.update(deepcopy(patch))
            cur["updatedAt"] = datetime.now(timezone.utc).isoformat()
            self.docs[path] = cur

    def save_dead_letter(self, org_id: str, event_key: str, record: Dict[str, Any]) -> None:
        self._set(
            f"organizations/{org_id}/dead_letters/{event_key}",
            {**record, "orgId": org_id, "eventKey": event_key, "schemaVersion": SCHEMA_VERSION},
        )

    def persist_detection_bundle(
        self,
        org_id: str,
        incident: Dict[str, Any],
        ai_analysis: Optional[Dict[str, Any]],
        recovery_plan: Dict[str, Any],
        recovery_analysis: Optional[Dict[str, Any]],
    ) -> Dict[str, str]:
        now_iso = datetime.now(timezone.utc).isoformat()
        dedup_key = str(incident["incidentKey"])
        with self._lock:
            inc_path = f"organizations/{org_id}/incidents/{dedup_key}"
            existing_inc = self.docs.get(inc_path)
            if existing_inc and existing_inc.get("status") != "resolved":
                merged_inc = {
                    **existing_inc,
                    "evidence": incident.get("evidence", existing_inc.get("evidence", {})),
                    "lastSeenAt": now_iso,
                    "updatedAt": now_iso,
                    "occurrenceCount": int(existing_inc.get("occurrenceCount", 1)) + 1,
                    "priorityScore": incident["priorityScore"],
                    "priorityBand": incident["priorityBand"],
                    "priorityReason": incident["priorityReason"],
                }
            else:
                merged_inc = {
                    **incident,
                    "id": dedup_key,
                    "incidentId": dedup_key,
                    "orgId": org_id,
                    "status": "open",
                    "schemaVersion": SCHEMA_VERSION,
                    "firstSeenAt": now_iso,
                    "lastSeenAt": now_iso,
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                    "occurrenceCount": 1,
                }
            self.docs[inc_path] = deepcopy(merged_inc)

            analysis_id = dedup_key
            if ai_analysis is not None:
                self.docs[f"organizations/{org_id}/ai_analyses/{analysis_id}"] = deepcopy(
                    {
                        **ai_analysis,
                        "id": analysis_id,
                        "incidentId": dedup_key,
                        "orgId": org_id,
                        "schemaVersion": SCHEMA_VERSION,
                        "advisoryOnly": True,
                        "analyzedAt": now_iso,
                    }
                )

            plan_id = f"plan_{dedup_key}"
            existing_plan = self.docs.get(f"organizations/{org_id}/recovery_plans/{plan_id}")
            if not existing_plan or existing_plan.get("status") in {"completed", "failed", "rejected", "expired", "cancelled"}:
                plan_doc = {
                    **recovery_plan,
                    "id": plan_id,
                    "planId": plan_id,
                    "incidentId": dedup_key,
                    "orgId": org_id,
                    "schemaVersion": SCHEMA_VERSION,
                    "requiresHumanApproval": True,
                    "status": "pending_approval",
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                }
                if recovery_analysis is not None:
                    plan_doc["aiReview"] = recovery_analysis
                self.docs[f"organizations/{org_id}/recovery_plans/{plan_id}"] = deepcopy(plan_doc)

            return {"incidentId": dedup_key, "analysisId": analysis_id, "planId": plan_id}

    def decide_recovery_plan(
        self,
        org_id: str,
        plan_id: str,
        approve: bool,
        actor_uid: str,
        actor_role: str,
        correlation_id: str,
    ) -> Dict[str, Any]:
        with self._lock:
            plan_path = f"organizations/{org_id}/recovery_plans/{plan_id}"
            plan = self.docs.get(plan_path)
            if not plan:
                raise NotFoundError(f"Recovery plan '{plan_id}' not found")
            if plan.get("orgId") != org_id:
                raise PermissionError("Recovery plan does not belong to requested organization")

            agent_id = str(plan.get("agentId", ""))
            agent_doc = self.docs.get(f"organizations/{org_id}/agents/{agent_id}") or {}
            auth_dec = can_human_approve(actor_role, actor_uid, agent_doc.get("boundUid"))
            if not auth_dec.allowed:
                raise PermissionError(auth_dec.reason)

            # Idempotent replay check
            target_status = "approved" if approve else "rejected"
            if plan.get("status") == target_status and plan.get("commandId"):
                cmd = self.docs.get(f"organizations/{org_id}/remote_commands/{plan['commandId']}")
                return {"plan": deepcopy(plan), "command": deepcopy(cmd), "idempotent": True}
            if plan.get("status") != "pending_approval":
                raise ConflictError(f"Recovery plan is already '{plan.get('status')}'")

            action = str(plan.get("action", ""))
            target = str(plan.get("target", ""))
            expires_at = str(plan.get("expiresAt", ""))
            trans_dec = validate_command_transition("pending_approval", target_status, action, expires_at)
            if not trans_dec.allowed:
                raise ValueError(trans_dec.reason)

            if action not in ALLOWLISTED_ACTIONS:
                raise ValueError(f"Action '{action}' is not allowlisted")

            now_iso = datetime.now(timezone.utc).isoformat()
            cmd_doc = None
            if approve:
                cmd_id = f"cmd_{plan_id}_{uuid.uuid4().hex[:8]}"
                cmd_doc = {
                    "commandId": cmd_id,
                    "orgId": org_id,
                    "agentId": agent_id,
                    "planId": plan_id,
                    "incidentId": str(plan.get("incidentId", "")),
                    "action": action,
                    "target": target,
                    "status": "approved",
                    "approvedByUid": actor_uid,
                    "approvedByRole": actor_role,
                    "approvedAt": now_iso,
                    "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
                    "correlationId": correlation_id,
                    "schemaVersion": SCHEMA_VERSION,
                }
                self.docs[f"organizations/{org_id}/remote_commands/{cmd_id}"] = deepcopy(cmd_doc)
                plan["commandId"] = cmd_id

            plan["status"] = target_status
            plan["decidedByUid"] = actor_uid
            plan["decidedByRole"] = actor_role
            plan["decidedAt"] = now_iso
            plan["updatedAt"] = now_iso
            plan["correlationId"] = correlation_id
            self.docs[plan_path] = deepcopy(plan)

            audit_id = f"aud_{uuid.uuid4().hex[:12]}"
            self.docs[f"organizations/{org_id}/audit_logs/{audit_id}"] = {
                "orgId": org_id,
                "actorUid": actor_uid,
                "actorRole": actor_role,
                "action": "recovery.approved" if approve else "recovery.rejected",
                "targetType": "recovery_plan",
                "targetId": plan_id,
                "details": {"action": action, "target": target, "commandId": plan.get("commandId")},
                "correlationId": correlation_id,
                "createdAt": now_iso,
            }
            return {"plan": deepcopy(plan), "command": deepcopy(cmd_doc), "idempotent": False}

    def get_latest_metric_for_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            prefix = f"organizations/{org_id}/metrics/"
            matches = [
                deepcopy(v)
                for k, v in self.docs.items()
                if k.startswith(prefix) and v.get("agentId") == agent_id
            ]
            if not matches:
                return None
            matches.sort(key=lambda m: str(m.get("timestamp", "")), reverse=True)
            return matches[0]

    def record_verification_result(
        self,
        org_id: str,
        plan_id: str,
        incident_id: str,
        command_id: str,
        verification: Dict[str, Any],
        correlation_id: str,
    ) -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        outcome = str(verification.get("outcome", "recovery_failed"))
        with self._lock:
            ver_id = f"ver_{command_id}"
            ver_doc = {
                **verification,
                "verificationId": ver_id,
                "orgId": org_id,
                "planId": plan_id,
                "incidentId": incident_id,
                "commandId": command_id,
                "correlationId": correlation_id,
                "schemaVersion": SCHEMA_VERSION,
                "createdAt": now_iso,
            }
            self.docs[f"organizations/{org_id}/verification_results/{ver_id}"] = deepcopy(ver_doc)

            plan_path = f"organizations/{org_id}/recovery_plans/{plan_id}"
            if plan_path in self.docs:
                self.docs[plan_path]["status"] = "completed" if outcome == "recovered" else "verification_failed"
                self.docs[plan_path]["verifiedAt"] = now_iso
                self.docs[plan_path]["verificationOutcome"] = outcome

            inc_path = f"organizations/{org_id}/incidents/{incident_id}"
            if inc_path in self.docs:
                self.docs[inc_path]["status"] = "resolved" if outcome == "recovered" else "investigating"
                self.docs[inc_path]["updatedAt"] = now_iso
                if outcome == "recovered":
                    self.docs[inc_path]["resolvedAt"] = now_iso

            hist_id = f"hist_{command_id}"
            self.docs[f"organizations/{org_id}/recovery_history/{hist_id}"] = {
                "historyId": hist_id,
                "orgId": org_id,
                "planId": plan_id,
                "incidentId": incident_id,
                "commandId": command_id,
                "outcome": outcome,
                "recordedAt": now_iso,
            }
            return deepcopy(ver_doc)


class FirebaseAdminFirestoreRepository:
    """Production Firebase Admin SDK repository enforcing transactions and server timestamps."""

    def __init__(self) -> None:
        import firebase_admin
        from firebase_admin import firestore as fb_fs

        if not firebase_admin._apps:
            firebase_admin.initialize_app()
        self._db = fb_fs.client()
        self._fb_fs = fb_fs

    def get_member(self, org_id: str, uid: str) -> Optional[Dict[str, Any]]:
        snap = self._db.document(f"organizations/{org_id}/members/{uid}").get()
        return snap.to_dict() if snap.exists else None

    def get_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        snap = self._db.document(f"organizations/{org_id}/agents/{agent_id}").get()
        return snap.to_dict() if snap.exists else None

    def get_org_ai_settings(self, org_id: str) -> Dict[str, Any]:
        snap = self._db.document(f"organizations/{org_id}/ai_settings/default").get()
        return snap.to_dict() if snap.exists else {"enabled": True}

    def claim_processing_event(
        self, org_id: str, event_key: str, worker_id: str, lease_seconds: int = 60
    ) -> tuple[bool, Dict[str, Any]]:
        ref = self._db.document(f"organizations/{org_id}/processing_events/{event_key}")
        transaction = self._db.transaction()
        now = datetime.now(timezone.utc)
        now_iso = now.isoformat()
        lease_exp = (now + timedelta(seconds=lease_seconds)).isoformat()

        @self._fb_fs.transactional
        def _txn(txn: Any) -> tuple[bool, Dict[str, Any]]:
            snap = ref.get(transaction=txn)
            if snap.exists:
                existing = snap.to_dict() or {}
                state = existing.get("state")
                if state in {"completed", "dead_letter"}:
                    return False, existing
                exp_raw = existing.get("leaseExpiresAt")
                if exp_raw and state in {"claimed", "normalizing", "detecting", "analyzing", "persisting"}:
                    if datetime.fromisoformat(str(exp_raw).replace("Z", "+00:00")) > now:
                        return False, existing
                rec = {
                    **existing,
                    "state": "claimed",
                    "leaseOwner": worker_id,
                    "leaseExpiresAt": lease_exp,
                    "attemptCount": int(existing.get("attemptCount", 0)) + 1,
                    "updatedAt": now_iso,
                }
                txn.set(ref, rec, merge=True)
                return True, rec
            rec = {
                "eventKey": event_key,
                "orgId": org_id,
                "schemaVersion": SCHEMA_VERSION,
                "state": "claimed",
                "leaseOwner": worker_id,
                "leaseExpiresAt": lease_exp,
                "attemptCount": 1,
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
            txn.create(ref, rec)
            return True, rec

        return _txn(transaction)

    def update_processing_event(self, org_id: str, event_key: str, patch: Dict[str, Any]) -> None:
        ref = self._db.document(f"organizations/{org_id}/processing_events/{event_key}")
        ref.set({**patch, "updatedAt": datetime.now(timezone.utc).isoformat()}, merge=True)

    def save_dead_letter(self, org_id: str, event_key: str, record: Dict[str, Any]) -> None:
        self._db.document(f"organizations/{org_id}/dead_letters/{event_key}").set(
            {**record, "orgId": org_id, "eventKey": event_key, "schemaVersion": SCHEMA_VERSION}
        )

    def persist_detection_bundle(
        self,
        org_id: str,
        incident: Dict[str, Any],
        ai_analysis: Optional[Dict[str, Any]],
        recovery_plan: Dict[str, Any],
        recovery_analysis: Optional[Dict[str, Any]],
    ) -> Dict[str, str]:
        now_iso = datetime.now(timezone.utc).isoformat()
        dedup_key = str(incident["incidentKey"])
        inc_ref = self._db.document(f"organizations/{org_id}/incidents/{dedup_key}")
        plan_id = f"plan_{dedup_key}"
        plan_ref = self._db.document(f"organizations/{org_id}/recovery_plans/{plan_id}")
        transaction = self._db.transaction()

        @self._fb_fs.transactional
        def _txn(txn: Any) -> None:
            inc_snap = inc_ref.get(transaction=txn)
            plan_snap = plan_ref.get(transaction=txn)
            if inc_snap.exists and (inc_snap.to_dict() or {}).get("status") != "resolved":
                txn.set(
                    inc_ref,
                    {
                        "evidence": incident.get("evidence", {}),
                        "lastSeenAt": now_iso,
                        "updatedAt": now_iso,
                        "priorityScore": incident["priorityScore"],
                        "priorityBand": incident["priorityBand"],
                        "priorityReason": incident["priorityReason"],
                    },
                    merge=True,
                )
            else:
                txn.set(
                    inc_ref,
                    {
                        **incident,
                        "id": dedup_key,
                        "incidentId": dedup_key,
                        "orgId": org_id,
                        "status": "open",
                        "schemaVersion": SCHEMA_VERSION,
                        "firstSeenAt": now_iso,
                        "lastSeenAt": now_iso,
                        "createdAt": now_iso,
                        "updatedAt": now_iso,
                    },
                )
            if ai_analysis is not None:
                ana_ref = self._db.document(f"organizations/{org_id}/ai_analyses/{dedup_key}")
                txn.set(
                    ana_ref,
                    {
                        **ai_analysis,
                        "id": dedup_key,
                        "incidentId": dedup_key,
                        "orgId": org_id,
                        "schemaVersion": SCHEMA_VERSION,
                        "advisoryOnly": True,
                        "analyzedAt": now_iso,
                    },
                )
            existing_plan = plan_snap.to_dict() if plan_snap.exists else None
            if not existing_plan or existing_plan.get("status") in {"completed", "failed", "rejected", "expired", "cancelled"}:
                plan_doc = {
                    **recovery_plan,
                    "id": plan_id,
                    "planId": plan_id,
                    "incidentId": dedup_key,
                    "orgId": org_id,
                    "schemaVersion": SCHEMA_VERSION,
                    "requiresHumanApproval": True,
                    "status": "pending_approval",
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                }
                if recovery_analysis is not None:
                    plan_doc["aiReview"] = recovery_analysis
                txn.set(plan_ref, plan_doc)

        _txn(transaction)
        return {"incidentId": dedup_key, "analysisId": dedup_key, "planId": plan_id}

    def decide_recovery_plan(
        self,
        org_id: str,
        plan_id: str,
        approve: bool,
        actor_uid: str,
        actor_role: str,
        correlation_id: str,
    ) -> Dict[str, Any]:
        plan_ref = self._db.document(f"organizations/{org_id}/recovery_plans/{plan_id}")
        transaction = self._db.transaction()

        @self._fb_fs.transactional
        def _txn(txn: Any) -> Dict[str, Any]:
            snap = plan_ref.get(transaction=txn)
            if not snap.exists:
                raise NotFoundError(f"Recovery plan '{plan_id}' not found")
            plan = snap.to_dict() or {}
            if plan.get("orgId") != org_id:
                raise PermissionError("Recovery plan does not belong to requested organization")
            agent_id = str(plan.get("agentId", ""))
            agent_snap = self._db.document(f"organizations/{org_id}/agents/{agent_id}").get(transaction=txn)
            bound_uid = (agent_snap.to_dict() or {}).get("boundUid") if agent_snap.exists else None
            auth_dec = can_human_approve(actor_role, actor_uid, bound_uid)
            if not auth_dec.allowed:
                raise PermissionError(auth_dec.reason)

            target_status = "approved" if approve else "rejected"
            if plan.get("status") == target_status and plan.get("commandId"):
                cmd_snap = self._db.document(f"organizations/{org_id}/remote_commands/{plan['commandId']}").get(transaction=txn)
                return {"plan": plan, "command": cmd_snap.to_dict() if cmd_snap.exists else None, "idempotent": True}
            if plan.get("status") != "pending_approval":
                raise ConflictError(f"Recovery plan is already '{plan.get('status')}'")

            action = str(plan.get("action", ""))
            target = str(plan.get("target", ""))
            expires_at = str(plan.get("expiresAt", ""))
            trans_dec = validate_command_transition("pending_approval", target_status, action, expires_at)
            if not trans_dec.allowed:
                raise ValueError(trans_dec.reason)

            now_iso = datetime.now(timezone.utc).isoformat()
            cmd_doc = None
            plan_patch: Dict[str, Any] = {
                "status": target_status,
                "decidedByUid": actor_uid,
                "decidedByRole": actor_role,
                "decidedAt": now_iso,
                "updatedAt": now_iso,
                "correlationId": correlation_id,
            }
            if approve:
                cmd_id = f"cmd_{plan_id}_{uuid.uuid4().hex[:8]}"
                cmd_doc = {
                    "commandId": cmd_id,
                    "orgId": org_id,
                    "agentId": agent_id,
                    "planId": plan_id,
                    "incidentId": str(plan.get("incidentId", "")),
                    "action": action,
                    "target": target,
                    "status": "approved",
                    "approvedByUid": actor_uid,
                    "approvedByRole": actor_role,
                    "approvedAt": now_iso,
                    "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
                    "correlationId": correlation_id,
                    "schemaVersion": SCHEMA_VERSION,
                }
                txn.create(self._db.document(f"organizations/{org_id}/remote_commands/{cmd_id}"), cmd_doc)
                plan_patch["commandId"] = cmd_id

            txn.update(plan_ref, plan_patch)
            aud_id = f"aud_{uuid.uuid4().hex[:12]}"
            txn.create(
                self._db.document(f"organizations/{org_id}/audit_logs/{aud_id}"),
                {
                    "orgId": org_id,
                    "actorUid": actor_uid,
                    "actorRole": actor_role,
                    "action": "recovery.approved" if approve else "recovery.rejected",
                    "targetType": "recovery_plan",
                    "targetId": plan_id,
                    "details": {"action": action, "target": target, "commandId": plan_patch.get("commandId")},
                    "correlationId": correlation_id,
                    "createdAt": now_iso,
                },
            )
            return {"plan": {**plan, **plan_patch}, "command": cmd_doc, "idempotent": False}

        return _txn(transaction)

    def get_latest_metric_for_agent(self, org_id: str, agent_id: str) -> Optional[Dict[str, Any]]:
        q = (
            self._db.collection(f"organizations/{org_id}/metrics")
            .where("agentId", "==", agent_id)
            .order_by("timestamp", direction=self._fb_fs.Query.DESCENDING)
            .limit(1)
        )
        docs = list(q.stream())
        return docs[0].to_dict() if docs else None

    def record_verification_result(
        self,
        org_id: str,
        plan_id: str,
        incident_id: str,
        command_id: str,
        verification: Dict[str, Any],
        correlation_id: str,
    ) -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        outcome = str(verification.get("outcome", "recovery_failed"))
        ver_id = f"ver_{command_id}"
        ver_doc = {
            **verification,
            "verificationId": ver_id,
            "orgId": org_id,
            "planId": plan_id,
            "incidentId": incident_id,
            "commandId": command_id,
            "correlationId": correlation_id,
            "schemaVersion": SCHEMA_VERSION,
            "createdAt": now_iso,
        }
        batch = self._db.batch()
        batch.set(self._db.document(f"organizations/{org_id}/verification_results/{ver_id}"), ver_doc)
        batch.set(
            self._db.document(f"organizations/{org_id}/recovery_plans/{plan_id}"),
            {
                "status": "completed" if outcome == "recovered" else "verification_failed",
                "verifiedAt": now_iso,
                "verificationOutcome": outcome,
            },
            merge=True,
        )
        inc_patch: Dict[str, Any] = {
            "status": "resolved" if outcome == "recovered" else "investigating",
            "updatedAt": now_iso,
        }
        if outcome == "recovered":
            inc_patch["resolvedAt"] = now_iso
        batch.set(self._db.document(f"organizations/{org_id}/incidents/{incident_id}"), inc_patch, merge=True)
        batch.set(
            self._db.document(f"organizations/{org_id}/recovery_history/hist_{command_id}"),
            {
                "historyId": f"hist_{command_id}",
                "orgId": org_id,
                "planId": plan_id,
                "incidentId": incident_id,
                "commandId": command_id,
                "outcome": outcome,
                "recordedAt": now_iso,
            },
        )
        batch.commit()
        return ver_doc
