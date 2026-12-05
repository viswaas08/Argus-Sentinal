# Agent Enrollment & Revocation

## Trusted Enrollment Verification Architecture
1. An organization `admin` or `owner` creates a pending agent and enrollment record containing only the **SHA-256 hash** (`tokenHash`) of a single-use token (`SNT1.<random>`) with a 10-minute `expiresAt`.
2. Raw tokens are never stored in Firestore or written to logs.
3. On the Host Agent, enrollment tokens are passed via protected stdin (`--enroll-stdin`) or a restrictive temporary file—never as visible CLI arguments in process listings.
4. **Trusted Verifier (`TrustedEnrollmentVerifier`)**: In production, enrollment claims must be processed by a separately deployed trusted backend service (using Firebase Admin SDK or Cloud Functions on Blaze) that validates the token hash, expiry, organization, agent ID, and revocation state, and atomically binds `boundUid` in a Firestore transaction.
5. **Spark Baseline Note**: On Firebase Spark (no Cloud Functions/Admin backend deployed), client-only Firestore Rules do not permit a pending anonymous client to self-activate an agent document; an authorized org admin or trusted verifier service must complete the binding.

## Revocation
Revoking an agent sets `status: 'revoked'` on `organizations/{orgId}/agents/{agentId}`. Firestore Security Rules immediately block all future metric writes, heartbeat updates, and command reads for revoked agents.
