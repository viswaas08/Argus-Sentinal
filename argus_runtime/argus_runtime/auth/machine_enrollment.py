"""Trusted local-runtime machine enrollment, credential issuance, rotation, and revocation."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
from datetime import datetime, timezone
from typing import Any, Dict, Optional


class MachineEnrollmentError(ValueError):
    """Raised when enrollment validation, replay protection, or binding fails."""


def hash_token_sha256(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def hash_machine_fingerprint(raw_fingerprint: str, org_id: str) -> str:
    """Privacy-preserving HMAC-SHA256 fingerprint hash scoped to organization."""
    return hmac.new(
        org_id.encode("utf-8"),
        (raw_fingerprint or "").strip().encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


class MachineEnrollmentBroker:
    """Atomic, tenant-isolated enrollment broker for Host Agents on the local Argus Runtime.

    Binds Firebase UID + Organization ID + Machine ID + Agent ID + privacy-preserving
    fingerprint hash, issues a unique revocable machine credential (separate from Google
    OAuth and Firebase Admin credentials), and supports credential rotation & revocation.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._machines: Dict[str, Dict[str, Any]] = {}
        self._agents: Dict[str, Dict[str, Any]] = {}
        self._audit_logs: list[Dict[str, Any]] = []

    @staticmethod
    def _key(org_id: str, entity_id: str) -> str:
        return f"{org_id}::{entity_id}"

    def register_session(
        self,
        *,
        org_id: str,
        session_id: str,
        raw_token: str,
        created_by_uid: str,
        expires_at: datetime,
        machine_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            record = {
                "sessionId": session_id,
                "orgId": org_id,
                "tokenHash": hash_token_sha256(raw_token),
                "createdByUid": created_by_uid,
                "boundMachineId": machine_id,
                "status": "pending",
                "expiresAt": expires_at,
                "createdAt": datetime.now(timezone.utc).isoformat(),
            }
            self._sessions[self._key(org_id, session_id)] = record
            self._audit_logs.append(
                {
                    "orgId": org_id,
                    "actorUid": created_by_uid,
                    "action": "enrollment_session_created",
                    "sessionId": session_id,
                    "at": record["createdAt"],
                }
            )
            return {k: v for k, v in record.items() if k != "tokenHash"}

    def revoke_session(self, *, org_id: str, session_id: str, actor_uid: str) -> None:
        with self._lock:
            rec = self._sessions.get(self._key(org_id, session_id))
            if not rec:
                raise MachineEnrollmentError("Enrollment session not found")
            rec["status"] = "revoked"
            self._audit_logs.append(
                {
                    "orgId": org_id,
                    "actorUid": actor_uid,
                    "action": "enrollment_session_revoked",
                    "sessionId": session_id,
                    "at": datetime.now(timezone.utc).isoformat(),
                }
            )

    def claim_enrollment(
        self,
        *,
        org_id: str,
        session_id: str,
        raw_token: str,
        actor_uid: str,
        actor_email: str,
        machine_id: str,
        machine_name: str,
        os_name: str,
        raw_fingerprint: str,
        agent_version: str,
        now: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        """Atomically redeem a single-use token and bind UID + org + machine + agent."""
        current = now or datetime.now(timezone.utc)
        with self._lock:
            session = self._sessions.get(self._key(org_id, session_id))
            if not session or session.get("orgId") != org_id:
                raise MachineEnrollmentError("Enrollment session not found for organization")
            if session.get("status") != "pending":
                raise MachineEnrollmentError(f"Enrollment session cannot be claimed (status={session.get('status')})")
            if session.get("expiresAt") <= current:
                session["status"] = "expired"
                raise MachineEnrollmentError("Enrollment token has expired")
            if hash_token_sha256(raw_token) != session.get("tokenHash"):
                raise MachineEnrollmentError("Invalid enrollment token")
            if session.get("boundMachineId") and session["boundMachineId"] != machine_id:
                raise MachineEnrollmentError("Machine ID does not match enrollment binding")

            mkey = self._key(org_id, machine_id)
            existing_machine = self._machines.get(mkey)
            if existing_machine and existing_machine.get("enrollmentStatus") == "enrolled":
                raise MachineEnrollmentError(f"Machine '{machine_id}' is already enrolled")

            agent_id = f"agent-{machine_id}"
            machine_secret = secrets.token_urlsafe(32)
            now_iso = current.isoformat()

            # Atomic state transition
            session["status"] = "claimed"
            session["claimedByUid"] = actor_uid
            session["claimedAt"] = now_iso

            machine_doc = {
                "orgId": org_id,
                "machineId": machine_id,
                "machineName": machine_name,
                "os": os_name,
                "ownerUid": actor_uid,
                "ownerEmail": actor_email,
                "agentId": agent_id,
                "fingerprintHash": hash_machine_fingerprint(raw_fingerprint, org_id),
                "enrollmentStatus": "enrolled",
                "status": "registered_pending_heartbeat",
                "enrolledAt": now_iso,
                "lastHeartbeat": None,
            }
            agent_doc = {
                "orgId": org_id,
                "agentId": agent_id,
                "machineId": machine_id,
                "ownerUid": actor_uid,
                "ownerEmail": actor_email,
                "enrollmentStatus": "enrolled",
                "status": "active",
                "version": agent_version,
                "credentialVersion": 1,
                "credentialHash": hash_token_sha256(machine_secret),
                "createdAt": now_iso,
                "lastSeen": None,
                "revokedAt": None,
            }
            self._machines[mkey] = machine_doc
            self._agents[self._key(org_id, agent_id)] = agent_doc
            self._audit_logs.append(
                {
                    "orgId": org_id,
                    "actorUid": actor_uid,
                    "action": "machine_enrolled",
                    "machineId": machine_id,
                    "agentId": agent_id,
                    "at": now_iso,
                }
            )
            return {
                "machine": dict(machine_doc),
                "agent": {k: v for k, v in agent_doc.items() if k != "credentialHash"},
                "machineCredential": machine_secret,
            }

    def authenticate_agent(self, *, org_id: str, agent_id: str, machine_credential: str) -> Dict[str, Any]:
        with self._lock:
            agent = self._agents.get(self._key(org_id, agent_id))
            if not agent:
                raise MachineEnrollmentError("Unknown agent")
            if agent.get("status") == "revoked" or agent.get("revokedAt") is not None:
                raise MachineEnrollmentError("Agent is revoked")
            if agent.get("status") == "disabled":
                raise MachineEnrollmentError("Agent is temporarily disabled")
            if hash_token_sha256(machine_credential) != agent.get("credentialHash"):
                raise MachineEnrollmentError("Invalid machine credential")
            return {k: v for k, v in agent.items() if k != "credentialHash"}

    def record_heartbeat(
        self,
        *,
        org_id: str,
        agent_id: str,
        machine_credential: str,
        now: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        current = (now or datetime.now(timezone.utc)).isoformat()
        with self._lock:
            agent = self._agents.get(self._key(org_id, agent_id))
            if not agent:
                raise MachineEnrollmentError("Unknown agent")
            if agent.get("status") == "revoked" or agent.get("revokedAt") is not None:
                raise MachineEnrollmentError("Agent is revoked")
            if hash_token_sha256(machine_credential) != agent.get("credentialHash"):
                raise MachineEnrollmentError("Invalid machine credential")
            agent["lastSeen"] = current
            machine = self._machines.get(self._key(org_id, agent["machineId"]))
            if machine:
                machine["lastHeartbeat"] = current
                machine["status"] = "online"
            return {"ok": True, "agentId": agent_id, "status": "online", "lastHeartbeat": current}

    def rotate_credential(self, *, org_id: str, agent_id: str, actor_uid: str) -> Dict[str, Any]:
        with self._lock:
            agent = self._agents.get(self._key(org_id, agent_id))
            if not agent:
                raise MachineEnrollmentError("Unknown agent")
            if agent.get("status") == "revoked":
                raise MachineEnrollmentError("Cannot rotate credential of a revoked agent")
            new_secret = secrets.token_urlsafe(32)
            agent["credentialVersion"] = int(agent.get("credentialVersion", 1)) + 1
            agent["credentialHash"] = hash_token_sha256(new_secret)
            now_iso = datetime.now(timezone.utc).isoformat()
            self._audit_logs.append(
                {
                    "orgId": org_id,
                    "actorUid": actor_uid,
                    "action": "machine_credential_rotated",
                    "agentId": agent_id,
                    "credentialVersion": agent["credentialVersion"],
                    "at": now_iso,
                }
            )
            return {
                "agentId": agent_id,
                "credentialVersion": agent["credentialVersion"],
                "machineCredential": new_secret,
            }

    def revoke_agent(self, *, org_id: str, agent_id: str, actor_uid: str) -> Dict[str, Any]:
        with self._lock:
            agent = self._agents.get(self._key(org_id, agent_id))
            if not agent:
                raise MachineEnrollmentError("Unknown agent")
            now_iso = datetime.now(timezone.utc).isoformat()
            agent["status"] = "revoked"
            agent["enrollmentStatus"] = "revoked"
            agent["revokedAt"] = now_iso
            machine = self._machines.get(self._key(org_id, agent["machineId"]))
            if machine:
                machine["status"] = "revoked"
                machine["enrollmentStatus"] = "revoked"
            self._audit_logs.append(
                {
                    "orgId": org_id,
                    "actorUid": actor_uid,
                    "action": "machine_revoked",
                    "agentId": agent_id,
                    "at": now_iso,
                }
            )
            return {"agentId": agent_id, "status": "revoked", "revokedAt": now_iso}

    def get_audit_logs(self, org_id: str) -> list[Dict[str, Any]]:
        with self._lock:
            return [dict(e) for e in self._audit_logs if e.get("orgId") == org_id]
