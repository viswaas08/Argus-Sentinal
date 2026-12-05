# Firestore Security Rules & Multi-Tenancy

## Tenant Isolation Model
All customer data is scoped under `organizations/{orgId}/...`. Individual accounts receive a personal workspace (`type: "individual"`) with a single `owner` member. Organization accounts (`type: "organization"`) support `admin`, `manager`, and `staff` roles.

## Key Security Guarantees
- **Role Enforcement:**
  - `owner` / `admin`: manage settings, members, invitations, agents, and approve recovery.
  - `manager`: assign incidents, review AI analysis, approve recovery, view FinOps.
  - `staff`: monitor assigned systems, investigate incidents, request recovery — **cannot** approve recovery or manage users/settings.
- **Machine Identity Binding:** Host Agents must match `boundUid == request.auth.uid` and `status != 'revoked'`. Agents cannot alter `orgId`, `boundUid`, or approve their own `remote_commands`.
- **Immutable Audit Logs:** `audit_logs` allow `create` only by authenticated members/admins with `actorUid == request.auth.uid`, and forbid `update` and `delete`.
- **Single-Use Enrollment:** `enrollments/{enrollmentId}` transitions from `pending` to `claimed` only if `expiresAt > request.time` and `claimedByUid == request.auth.uid`.
