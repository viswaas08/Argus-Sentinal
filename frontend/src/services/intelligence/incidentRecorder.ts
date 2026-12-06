import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

export function buildIncidentFingerprint(
  orgId: string,
  applicationId: string,
  normalizedIssueType: string
): string {
  return `${orgId}::${applicationId}::${normalizedIssueType.trim().toLowerCase()}`;
}
import { db } from '../../lib/firebase';
import {
  clearAiUsageLogs,
  getAiWorkerUrl,
  prioritizeIncidentWithAdaptationAi,
  type AdaptationAiPriorityResult,
} from '../ai/workerAiClient';
import {
  dispatchFirestoreRecoveryCommand,
  type AnalyzedSimulatorSnapshot,
} from '../simulators/firestoreBridge';

const lastRecordedSignature = new Map<string, string>();
const activeIncidentDocId = new Map<string, string>();
const lastTelemetryLogAt = new Map<string, number>();
const inFlightPrioritization = new Map<string, Promise<void>>();

function deriveFallbackFactors(band: string) {
  switch (band) {
    case 'P1':
      return { severity: 5, businessImpact: 5, urgency: 5 };
    case 'P2':
      return { severity: 4, businessImpact: 4, urgency: 4 };
    case 'P3':
      return { severity: 3, businessImpact: 3, urgency: 3 };
    case 'P4':
      return { severity: 2, businessImpact: 2, urgency: 2 };
    default:
      return { severity: 1, businessImpact: 1, urgency: 1 };
  }
}

export async function recordContinuousSimulatorLog(params: {
  orgId: string;
  applicationId: string;
  displayName: string;
  analyzed: AnalyzedSimulatorSnapshot;
}): Promise<void> {
  const firestore = db;
  if (!firestore || !params.orgId) return;

  const key = `${params.orgId}::${params.applicationId}`;
  const now = Date.now();
  const prev = lastTelemetryLogAt.get(key) || 0;
  // Throttle to at most once every 5s per application to keep a continuous, readable log stream
  if (now - prev < 5000) return;
  lastTelemetryLogAt.set(key, now);

  const state = String(params.analyzed.telemetry.status || 'healthy').toLowerCase();
  const scenario = String(params.analyzed.telemetry.activeScenario || 'none');

  try {
    await addDoc(collection(firestore, 'organizations', params.orgId, 'telemetry'), {
      orgId: params.orgId,
      applicationId: params.applicationId,
      displayName: params.displayName,
      state,
      activeScenario: scenario,
      latencyMs: params.analyzed.telemetry.averageLatencyMs ?? null,
      metrics: {
        cpuUsagePercent: params.analyzed.telemetry.cpuUsagePercent ?? null,
        memoryUsagePercent: params.analyzed.telemetry.memoryUsagePercent ?? null,
        diskUsagePercent: params.analyzed.telemetry.diskUsagePercent ?? null,
      },
      dependencies: params.analyzed.telemetry.dependencies || {},
      provenance: 'browser_session',
      recordedAtIso: new Date(now).toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient telemetry write failures
  }
}

export async function recordOrUpdateSimulatorIncident(params: {
  orgId: string;
  applicationId: string;
  displayName: string;
  analyzed: AnalyzedSimulatorSnapshot;
}): Promise<void> {
  const firestore = db;
  if (!firestore || !params.orgId) return;

  const { orgId, applicationId, displayName, analyzed } = params;
  const key = `${orgId}::${applicationId}`;
  const state = String(analyzed.telemetry.status || 'unknown').toLowerCase();
  const scenario = String(analyzed.telemetry.activeScenario || 'none');

  // Always emit continuous telemetry log entry
  void recordContinuousSimulatorLog(params);

  if (analyzed.issueAnalysis) {
    const anomalyType =
      scenario && scenario !== 'none'
        ? scenario
        : analyzed.anomaly?.detectionMethod || 'service_degradation';
    const fingerprint = buildIncidentFingerprint(orgId, applicationId, anomalyType);
    const sig = `open:${anomalyType}`;
    const nowIso = new Date().toISOString();
    const telemetrySnapshot = {
      cpuUsagePercent: analyzed.telemetry.cpuUsagePercent ?? null,
      memoryUsagePercent: analyzed.telemetry.memoryUsagePercent ?? null,
      diskUsagePercent: analyzed.telemetry.diskUsagePercent ?? null,
      averageLatencyMs: analyzed.telemetry.averageLatencyMs ?? null,
      databaseStatus: analyzed.telemetry.dependencies?.database ?? null,
    };

    if (lastRecordedSignature.get(key) === sig && activeIncidentDocId.has(key)) {
      // Recurring observation of same active issue: refresh lastSeenAt & evidence without recreating
      // and without overwriting operator lifecycle status (e.g. investigating / assigned_to_engineer).
      const existingId = activeIncidentDocId.get(key)!;
      try {
        await updateDoc(doc(firestore, 'organizations', orgId, 'incidents', existingId), {
          lastSeenAt: nowIso,
          evidence: analyzed.issueAnalysis.evidence,
          telemetrySnapshot,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore if doc was deleted
      }
      return;
    }
    if (inFlightPrioritization.has(key)) return;

    const job = (async () => {
      // Check Firestore for any existing active incident matching this fingerprint (limit 50 to avoid missing active docs behind resolved history)
      let existingActiveDocId: string | null = null;
      try {
        const snap = await getDocs(
          query(
            collection(firestore, 'organizations', orgId, 'incidents'),
            where('fingerprint', '==', fingerprint),
            limit(50)
          )
        );
        const activeMatch = snap.docs.find((d) => d.data()?.status !== 'resolved');
        if (activeMatch) {
          existingActiveDocId = activeMatch.id;
        }
      } catch {
        existingActiveDocId = null;
      }

      if (existingActiveDocId) {
        activeIncidentDocId.set(key, existingActiveDocId);
        await updateDoc(doc(firestore, 'organizations', orgId, 'incidents', existingActiveDocId), {
          lastSeenAt: nowIso,
          evidence: analyzed.issueAnalysis!.evidence,
          telemetrySnapshot,
          updatedAt: serverTimestamp(),
        });
        lastRecordedSignature.set(key, sig);
        return;
      }

      // New occurrence (or previous occurrence was resolved)
      const docId = `sim-${applicationId}-${Date.now()}`;
      activeIncidentDocId.set(key, docId);
      const incRef = doc(firestore, 'organizations', orgId, 'incidents', docId);
      const band = analyzed.issueAnalysis!.severityLabel;
      const firstRec = analyzed.issueAnalysis!.recommendations[0];
      const defaultActionId =
        firstRec?.operationId === 'verify_dependency_connectivity'
          ? 'reconnect-simulated-database'
          : 'restart-simulated-service';

      let aiPriority: AdaptationAiPriorityResult | null = null;
      const workerUrl = getAiWorkerUrl();
      if (workerUrl) {
        try {
          aiPriority = await prioritizeIncidentWithAdaptationAi({
            workerUrl,
            applicationId,
            telemetry: analyzed.telemetry as unknown as Record<string, unknown>,
            evidence: analyzed.issueAnalysis!.evidence,
            allowlistedActions: ['restart-simulated-service', 'reconnect-simulated-database'],
          });
        } catch {
          aiPriority = null;
        }
      }

      const finalBand = aiPriority?.priorityBand || band;
      const finalScore = aiPriority?.priorityScore ?? analyzed.issueAnalysis!.priorityScore;
      const sev =
        finalBand === 'P1'
          ? 'critical'
          : finalBand === 'P2' || finalBand === 'P3'
          ? 'high'
          : 'medium';
      const factors = aiPriority
        ? {
            severity: aiPriority.severity,
            businessImpact: aiPriority.businessImpact,
            urgency: aiPriority.urgency,
          }
        : deriveFallbackFactors(finalBand);

      const priorityReason =
        aiPriority?.priorityReason ||
        `Fallback rule (${finalBand}, score ${finalScore.toFixed(2)}): configure Adaptation AI Worker in Profile/Admin for AI prioritization.`;

      await setDoc(
        incRef,
        {
          orgId,
          agentId: applicationId,
          applicationId,
          target: displayName,
          fingerprint,
          anomalyType,
          title: analyzed.issueAnalysis!.problemSummary,
          rootCauseSummary: aiPriority?.probableRootCause || analyzed.issueAnalysis!.problemSummary,
          severity: sev,
          priorityBand: finalBand,
          priorityScore: finalScore,
          priorityFactors: factors,
          priorityReason,
          prioritizedBy: aiPriority ? 'adaptation_ai' : 'deterministic_fallback',
          priorityModel: aiPriority?.model || 'deterministic-fallback',
          status: 'open',
          source: 'simulator_sync',
          provenance: 'simulator_generated',
          evidence: analyzed.issueAnalysis!.evidence,
          telemetrySnapshot,
          recommendedActionId: aiPriority?.recommendedActionId || defaultActionId,
          lastSeenAt: nowIso,
          updatedAt: serverTimestamp(),
          createdAt: nowIso,
        },
        { merge: true }
      );
      lastRecordedSignature.set(key, sig);
    })().finally(() => {
      inFlightPrioritization.delete(key);
    });

    inFlightPrioritization.set(key, job);
    await job;
  } else if (state === 'healthy') {
    const sig = 'resolved:healthy';
    if (lastRecordedSignature.get(key) === sig) return;
    const currentDocId = activeIncidentDocId.get(key) || `sim-${applicationId}`;
    const incRef = doc(firestore, 'organizations', orgId, 'incidents', currentDocId);
    try {
      const existing = await getDoc(incRef);
      if (existing.exists() && existing.data()?.status !== 'resolved') {
        await setDoc(
          incRef,
          {
            status: 'resolved',
            resolvedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      lastRecordedSignature.set(key, sig);
      activeIncidentDocId.delete(key);
    } catch {
      // Ignore transient read/update errors
    }
  }
}

export async function reprioritizeIncidentWithAdaptationAi(
  orgId: string,
  incident: Record<string, unknown>
): Promise<AdaptationAiPriorityResult> {
  const workerUrl = getAiWorkerUrl();
  if (!workerUrl) {
    throw new Error('Adaptation AI Worker URL is not configured. Set it in Profile or Admin Panel.');
  }
  const applicationId = String(incident.applicationId || incident.agentId || incident.target || 'unknown');
  const evidence = Array.isArray(incident.evidence) ? incident.evidence.map(String) : [];
  const result = await prioritizeIncidentWithAdaptationAi({
    workerUrl,
    applicationId,
    telemetry: {
      title: incident.title || incident.anomalyType,
      target: incident.target,
      anomalyType: incident.anomalyType,
      rootCauseSummary: incident.rootCauseSummary,
      currentPriorityBand: incident.priorityBand,
      currentPriorityScore: incident.priorityScore,
    },
    evidence,
  });

  if (db && orgId && incident.id) {
    await setDoc(
      doc(db, 'organizations', orgId, 'incidents', String(incident.id)),
      {
        priorityBand: result.priorityBand,
        priorityScore: result.priorityScore,
        priorityFactors: {
          severity: result.severity,
          businessImpact: result.businessImpact,
          urgency: result.urgency,
        },
        priorityReason: result.priorityReason,
        prioritizedBy: result.prioritizedBy,
        priorityModel: result.model,
        rootCauseSummary: result.probableRootCause || incident.rootCauseSummary,
        recommendedActionId: result.recommendedActionId || incident.recommendedActionId,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
  return result;
}

export async function resolveIncidentAndRestoreSimulator(params: {
  orgId: string;
  incidentId: string;
  applicationId?: string;
  actorUid: string;
  actionId?: string;
  resolutionReason?: string;
}): Promise<void> {
  const firestore = db;
  if (!firestore || !params.orgId || !params.incidentId) return;

  const nowIso = new Date().toISOString();
  await updateDoc(doc(firestore, 'organizations', params.orgId, 'incidents', params.incidentId), {
    status: 'resolved',
    resolvedAt: nowIso,
    resolvedByUid: params.actorUid,
    resolutionActionId: params.actionId || 'manual_resolve',
    resolutionType: params.actionId ? 'recovery_verified' : 'manual_resolution',
    resolutionReason: params.resolutionReason || (params.actionId ? `Executed ${params.actionId}` : 'Manual operator resolution'),
    updatedAt: serverTimestamp(),
  });

  if (params.applicationId) {
    const key = `${params.orgId}::${params.applicationId}`;
    lastRecordedSignature.set(key, 'resolved:healthy');
    activeIncidentDocId.delete(key);

    if (params.actionId) {
      try {
        await dispatchFirestoreRecoveryCommand({
          orgId: params.orgId,
          applicationId: params.applicationId,
          actionId: params.actionId,
          targetId: 'all',
          approvedByUid: params.actorUid,
          idempotencyKey: `inc-resolve-${crypto.randomUUID()}`,
        });
      } catch {
        // Continue restoring simulatorSync state even if command queue fails
      }
    }

    try {
      await setDoc(
        doc(firestore, 'organizations', params.orgId, 'simulatorSync', params.applicationId),
        {
          orgId: params.orgId,
          applicationId: params.applicationId,
          status: 'healthy',
          activeScenario: 'none',
          cpuUsagePercent: 28,
          memoryUsagePercent: 42,
          averageLatencyMs: 21,
          dependencies: { database: 'healthy', network: 'healthy' },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Ignore if simulatorSync doc does not exist
    }
  }
}

export async function markIncidentSolvedByEngineer(params: {
  orgId: string;
  incidentId: string;
  applicationId?: string;
  actorUid: string;
}): Promise<void> {
  const firestore = db;
  if (!firestore || !params.orgId || !params.incidentId) return;

  const nowIso = new Date().toISOString();
  await updateDoc(doc(firestore, 'organizations', params.orgId, 'incidents', params.incidentId), {
    status: 'assigned_to_engineer',
    assignedToEngineerAt: nowIso,
    assignedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  });

  if (params.applicationId) {
    const key = `${params.orgId}::${params.applicationId}`;
    lastRecordedSignature.set(key, `assigned_to_engineer:${params.incidentId}`);
  }
}

export async function clearAllWorkspaceLogsAndReset(params: {
  orgId: string;
  actorUid: string;
  actorRole: string;
}): Promise<{ deletedCount: number; resetApps: number; failedCollections: string[] }> {
  const firestore = db;
  if (!firestore || !params.orgId) {
    return { deletedCount: 0, resetApps: 0, failedCollections: [] };
  }

  const collectionsToClear = [
    'telemetry',
    'incidents',
    'recoveryExecutions',
    'simulatorCommands',
    'verificationResults',
    'ai_analyses',
  ];

  let deletedCount = 0;
  const failedCollections: string[] = [];
  for (const colName of collectionsToClear) {
    try {
      const snap = await getDocs(collection(firestore, 'organizations', params.orgId, colName));
      await Promise.all(
        snap.docs.map((d) =>
          deleteDoc(d.ref).then(() => {
            deletedCount += 1;
          })
        )
      );
    } catch {
      failedCollections.push(colName);
    }
  }

  // Simulators own their simulated state; central reset clears central workspace logs/records only.
  const resetApps = 0;

  lastRecordedSignature.clear();
  activeIncidentDocId.clear();
  lastTelemetryLogAt.clear();
  clearAiUsageLogs();

  try {
    await addDoc(collection(firestore, 'organizations', params.orgId, 'audit_logs'), {
      orgId: params.orgId,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'workspace.logs_cleared_and_reset',
      targetType: 'organization',
      targetId: params.orgId,
      details: { deletedCount, resetApps, failedCollections },
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Ignore
  }

  if (failedCollections.length > 0 && deletedCount === 0) {
    throw new Error(
      `Permission denied or error clearing: ${failedCollections.join(', ')}. Ensure Firestore rules are deployed and you are workspace owner/admin.`
    );
  }

  return { deletedCount, resetApps, failedCollections };
}
