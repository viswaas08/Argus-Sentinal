import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { clearAiUsageLogs } from '../ai/workerAiClient';

export function buildIncidentFingerprint(
  orgId: string,
  targetId: string,
  normalizedIssueType: string
): string {
  return `${orgId}::${targetId}::${normalizedIssueType.trim().toLowerCase()}`;
}

export async function clearAllWorkspaceLogsAndReset(params: {
  orgId: string;
  actorUid: string;
  actorEmail?: string | null;
}): Promise<{ deletedCount: number }> {
  if (!db) throw new Error('Firestore not initialized');
  const { orgId, actorUid, actorEmail } = params;
  let deletedCount = 0;

  const collectionsToClear = [
    'incidents',
    'incidentEvents',
    'metrics',
    'telemetrySummaries',
    'diagnosticReports',
    'remote_commands',
    'recoveryExecutions',
    'verificationResults',
    'ai_analyses',
  ];

  for (const colName of collectionsToClear) {
    const snap = await getDocs(
      query(collection(db, 'organizations', orgId, colName), limit(250))
    );
    for (const d of snap.docs) {
      await deleteDoc(doc(db, 'organizations', orgId, colName, d.id));
      deletedCount += 1;
    }
  }

  clearAiUsageLogs();

  await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
    orgId,
    actorType: 'user',
    actorId: actorUid,
    actorEmail: actorEmail || null,
    action: 'workspace.logs_cleared_and_reset',
    targetId: orgId,
    details: { deletedCount },
    at: serverTimestamp(),
  });

  return { deletedCount };
}

export async function markIncidentLocallyAcknowledged(params: {
  orgId: string;
  incidentId: string;
  actorUid: string;
}): Promise<void> {
  if (!db) return;
  await updateDoc(doc(db, 'organizations', params.orgId, 'incidents', params.incidentId), {
    status: 'acknowledged',
    acknowledgedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  });
}
