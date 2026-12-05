# Developer Admin Console

The Developer Admin Console (`/developer-admin`) is a private platform-level operations interface.

## Access Control
- Protected by Firebase custom claim `platformAdmin === true` or an active `platform_admins/{uid}` document.
- Enforced in `firebase/firestore.rules` (`isPlatformAdmin()`) and verified in `AuthContext.tsx` and `DeveloperAdminPage.tsx`.
- Ordinary organization `admin`, `manager`, `staff`, and `owner` users are denied access.
- Platform admins cannot bypass customer recovery approval policy on host machines.

## Capabilities
- **Overview:** Real-time counts of users, individual/org workspaces, heartbeat-derived agent states, open/P1 incidents, predictions, releases, and audit events.
- **Users & Organizations:** Search and audited suspension/reactivation.
- **Host Agents:** Platform-wide inspection and audited revocation.
- **AI Workers:** Live heartbeat-driven status for Prediction, Detection, Recovery, and Verification workers.
- **Platform Settings:** Configurable enrollment expiry, default metric intervals, and maintenance mode.
