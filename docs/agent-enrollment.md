# Agent Enrollment & Revocation

## Spark-Compatible Machine Identity Tradeoffs
In the Firebase Spark baseline (no Cloud Functions), the Host Agent uses **Firebase Anonymous Authentication** combined with **Firestore Security Rules document-level UID binding**:
- An organization Admin/Owner generates a single-use token (`SNT1.<random>`) in the dashboard.
- Only the **SHA-256 hash** (`tokenHash`) is stored in `organizations/{orgId}/enrollments/{enrollmentId}` with a 10-minute `expiresAt`.
- The Host Agent authenticates anonymously, validates the token, and atomically commits `status: 'claimed'`, `claimedByUid == request.auth.uid`, and `boundUid == request.auth.uid` on `agents/{agentId}`.
- Firestore Security Rules prevent claiming expired, already-claimed, or mismatched-org enrollments, and prevent an agent from changing its `orgId` or `boundUid`.
- **Alternative (Blaze / Local Admin Utility):** A trusted Admin SDK provisioning service can mint custom tokens if anonymous auth is disabled.

## Revocation
Revoking an agent sets `status: 'revoked'` on `organizations/{orgId}/agents/{agentId}`, immediately blocking all future metric writes and command reads in Firestore Security Rules.
