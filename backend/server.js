import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createArgusApp } from './src/app.js';
import { checkOfflineAgents, createAlertDispatcher } from './src/services/alertService.js';

if (getApps().length === 0) {
  const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawSa && rawSa.trim().startsWith('{')) {
    initializeApp({ credential: cert(JSON.parse(rawSa)) });
    console.log('Firebase Admin initialized with FIREBASE_SERVICE_ACCOUNT_JSON');
  } else {
    initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || 'argus-sentinal' });
    console.warn('Firebase Admin initialized without FIREBASE_SERVICE_ACCOUNT_JSON; set it on Render for Firestore/Auth admin operations.');
  }
}

const db = getFirestore();
const auth = getAuth();
const commandCache = new Map();

// Listener-backed cache for approved remote commands so GET /api/v1/agent/commands never polls Firestore
db.collectionGroup('remote_commands')
  .where('status', '==', 'approved')
  .onSnapshot(
    (snap) => {
      const next = new Map();
      for (const doc of snap.docs) {
        const d = doc.data();
        const orgId = doc.ref.parent.parent?.id;
        if (!orgId || !d.agentId) continue;
        const key = `${orgId}:${d.agentId}`;
        const list = next.get(key) || [];
        list.push({
          commandId: doc.id,
          incidentId: d.incidentId,
          agentId: d.agentId,
          action: d.action,
          target: d.target,
          status: d.status,
          approvedByUid: d.approvedByUid,
          expiresAt:
            typeof d.expiresAt?.toDate === 'function'
              ? d.expiresAt.toDate().toISOString()
              : d.expiresAt,
        });
        next.set(key, list);
      }
      commandCache.clear();
      for (const [k, v] of next.entries()) {
        commandCache.set(k, v);
      }
    },
    (err) => {
      console.error('remote_commands cache listener error:', err.message);
    }
  );

const onAlert = createAlertDispatcher({ db, Timestamp });

// Check for agents that missed 3 consecutive 60s heartbeats (180s stale)
setInterval(() => {
  checkOfflineAgents({ db, Timestamp, onAlert }).catch((err) => {
    console.error('checkOfflineAgents error:', err.message);
  });
}, 60_000).unref();

const app = createArgusApp({ db, auth, Timestamp, commandCache, onAlert });
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Argus Sentinel backend listening on ${port}`));
