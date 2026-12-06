import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { db as primaryDb } from '../../lib/firebase';
import { forecastLinearTrend, type ForecastResult } from '../analytics/numerical';
import {
  analyzeBrowserIssueAndRecommendRecovery,
  evaluateBrowserDetection,
  evaluateRecoveryVerification,
  type BrowserAnomalyResult,
  type BrowserIssueAnalysis,
  type VerificationOutcome,
} from '../intelligence/priorityEngine';

export interface ExternalFirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  appId?: string;
}

export interface SimulatorTelemetryDoc {
  applicationId: string;
  status?: string;
  simulationMode?: boolean;
  cpuUsagePercent?: number | null;
  memoryUsagePercent?: number | null;
  diskUsagePercent?: number | null;
  averageLatencyMs?: number | null;
  errorRate?: number | null;
  requestRate?: number | null;
  dependencies?: Record<string, string>;
  database?: Record<string, unknown> | null;
  activeScenario?: string | null;
  updatedAt?: unknown;
}

export interface AnalyzedSimulatorSnapshot {
  applicationId: string;
  telemetry: SimulatorTelemetryDoc;
  anomaly: BrowserAnomalyResult | null;
  prediction: ForecastResult | null;
  issueAnalysis: BrowserIssueAnalysis | null;
  receivedAt: number;
}

const secondaryFirestoreCache = new Map<string, Firestore>();

export function getSimulatorFirestore(
  applicationId: string,
  externalConfig?: ExternalFirebaseConfig | null
): Firestore | null {
  if (!externalConfig || !externalConfig.apiKey || !externalConfig.projectId) {
    return primaryDb;
  }
  const cacheKey = `${applicationId}::${externalConfig.projectId}`;
  const cached = secondaryFirestoreCache.get(cacheKey);
  if (cached) return cached;

  const appName = `sim-${applicationId}-${externalConfig.projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const simApp: FirebaseApp = existing
    ? getApp(appName)
    : initializeApp(
        {
          apiKey: externalConfig.apiKey,
          authDomain: externalConfig.authDomain || `${externalConfig.projectId}.firebaseapp.com`,
          projectId: externalConfig.projectId,
          appId: externalConfig.appId || '',
        },
        appName
      );
  const simDb = getFirestore(simApp);
  secondaryFirestoreCache.set(cacheKey, simDb);
  return simDb;
}

export function analyzeSimulatorTelemetry(
  applicationId: string,
  displayName: string,
  telemetry: SimulatorTelemetryDoc,
  latencyHistory: number[]
): AnalyzedSimulatorSnapshot {
  const deps = telemetry.dependencies || {};
  const metricVal =
    typeof telemetry.averageLatencyMs === 'number' && Number.isFinite(telemetry.averageLatencyMs)
      ? telemetry.averageLatencyMs
      : typeof telemetry.cpuUsagePercent === 'number' && Number.isFinite(telemetry.cpuUsagePercent)
      ? telemetry.cpuUsagePercent
      : 0;

  const metricName =
    typeof telemetry.averageLatencyMs === 'number' ? 'averageLatencyMs' : 'cpuUsagePercent';
  const staticThreshold = metricName === 'averageLatencyMs' ? 1000 : 85;

  const anomaly = evaluateBrowserDetection(
    applicationId,
    metricName,
    metricVal,
    latencyHistory,
    deps,
    staticThreshold
  );
  const nextHist = [...latencyHistory, metricVal].slice(-50);
  const prediction = forecastLinearTrend(nextHist, 3);
  const state = String(telemetry.status || (anomaly.anomalous ? 'degraded' : 'healthy')).toLowerCase();

  const issueAnalysis = analyzeBrowserIssueAndRecommendRecovery({
    applicationId,
    displayName,
    state,
    lastHttpStatus: 200,
    lastError: null,
    corsRestricted: false,
    dependencies: deps,
    anomaly,
  });

  return {
    applicationId,
    telemetry,
    anomaly,
    prediction,
    issueAnalysis,
    receivedAt: Date.now(),
  };
}

export function subscribeSimulatorFirestore(params: {
  orgId: string;
  applicationId: string;
  displayName: string;
  externalConfig?: ExternalFirebaseConfig | null;
  onSnapshotData: (snapshot: AnalyzedSimulatorSnapshot) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const targetDb = getSimulatorFirestore(params.applicationId, params.externalConfig);
  if (!targetDb) {
    return () => undefined;
  }

  const history: number[] = [];
  const telemetryDocRef = params.externalConfig?.projectId
    ? doc(targetDb, 'simulators', params.applicationId)
    : doc(targetDb, 'organizations', params.orgId, 'simulatorSync', params.applicationId);

  return onSnapshot(
    telemetryDocRef,
    (snap) => {
      if (!snap.exists()) return;
      const raw = snap.data() as SimulatorTelemetryDoc;
      const analyzed = analyzeSimulatorTelemetry(
        params.applicationId,
        params.displayName,
        { ...raw, applicationId: params.applicationId, simulationMode: true },
        history
      );
      const val =
        typeof raw.averageLatencyMs === 'number'
          ? raw.averageLatencyMs
          : typeof raw.cpuUsagePercent === 'number'
          ? raw.cpuUsagePercent
          : null;
      if (val !== null) {
        history.push(val);
        if (history.length > 50) history.shift();
      }
      params.onSnapshotData(analyzed);
    },
    (err) => params.onError?.(err)
  );
}

export async function dispatchFirestoreRecoveryCommand(params: {
  orgId: string;
  applicationId: string;
  actionId: string;
  targetId: string;
  parameters?: Record<string, unknown>;
  approvedByUid: string;
  idempotencyKey: string;
  externalConfig?: ExternalFirebaseConfig | null;
}): Promise<string> {
  const targetDb = getSimulatorFirestore(params.applicationId, params.externalConfig);
  if (!targetDb) {
    throw new Error('Firestore is not configured for this simulator.');
  }
  const cmdCollection = params.externalConfig?.projectId
    ? collection(targetDb, 'simulators', params.applicationId, 'commands')
    : collection(targetDb, 'organizations', params.orgId, 'simulatorCommands');

  const docRef = await addDoc(cmdCollection, {
    orgId: params.orgId,
    applicationId: params.applicationId,
    actionId: params.actionId,
    targetId: params.targetId,
    parameters: params.parameters || {},
    approvedByUid: params.approvedByUid,
    idempotencyKey: params.idempotencyKey,
    status: 'pending',
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

export function subscribeSimulatorCommands(params: {
  orgId: string;
  applicationId: string;
  externalConfig?: ExternalFirebaseConfig | null;
  onCommands: (commands: Array<Record<string, unknown>>) => void;
}): Unsubscribe {
  const targetDb = getSimulatorFirestore(params.applicationId, params.externalConfig);
  if (!targetDb) return () => undefined;

  const cmdCollection = params.externalConfig?.projectId
    ? collection(targetDb, 'simulators', params.applicationId, 'commands')
    : collection(targetDb, 'organizations', params.orgId, 'simulatorCommands');

  return onSnapshot(query(cmdCollection, orderBy('createdAt', 'desc')), (snap) => {
    params.onCommands(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}

export interface LearnedRecoveryRule {
  problemKey: string;
  preferredActionId: string;
  successCount: number;
  failureCount: number;
  confidenceScore: number;
  lastUpdatedAt: string;
}

export async function hashSimulatorApiKey(rawKey: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawKey.trim());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function defaultDesignatedApiKey(applicationId: string): string {
  return `argus-sim-${applicationId}`;
}

export function selectLearnedRecoveryAction(
  learnedRules: Record<string, LearnedRecoveryRule>,
  problemKey: string,
  fallbackActionId: string
): { actionId: string; learned: boolean; confidenceScore: number } {
  const rule = learnedRules[problemKey];
  if (rule && rule.successCount > rule.failureCount && rule.preferredActionId) {
    return {
      actionId: rule.preferredActionId,
      learned: true,
      confidenceScore: rule.confidenceScore,
    };
  }
  return { actionId: fallbackActionId, learned: false, confidenceScore: 0.5 };
}

export async function recordRecoveryLearningFeedback(params: {
  orgId: string;
  applicationId: string;
  problemKey: string;
  actionId: string;
  succeeded: boolean;
}): Promise<LearnedRecoveryRule | null> {
  if (!primaryDb || !params.orgId || !params.applicationId) return null;
  const ref = doc(primaryDb, 'organizations', params.orgId, 'aiLearning', params.applicationId);
  const snap = await getDoc(ref);
  const existingData = snap.exists() ? (snap.data() as { rules?: Record<string, LearnedRecoveryRule> }) : {};
  const rules = { ...(existingData.rules || {}) };
  const prev = rules[params.problemKey] || {
    problemKey: params.problemKey,
    preferredActionId: params.actionId,
    successCount: 0,
    failureCount: 0,
    confidenceScore: 0.5,
    lastUpdatedAt: new Date().toISOString(),
  };

  const successCount = prev.successCount + (params.succeeded ? 1 : 0);
  const failureCount = prev.failureCount + (params.succeeded ? 0 : 1);
  const total = successCount + failureCount;
  const confidenceScore = total > 0 ? Math.round((successCount / total) * 100) / 100 : 0.5;
  const updatedRule: LearnedRecoveryRule = {
    problemKey: params.problemKey,
    preferredActionId: params.succeeded ? params.actionId : prev.preferredActionId,
    successCount,
    failureCount,
    confidenceScore,
    lastUpdatedAt: new Date().toISOString(),
  };
  rules[params.problemKey] = updatedRule;

  await setDoc(
    ref,
    {
      orgId: params.orgId,
      applicationId: params.applicationId,
      rules,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  return updatedRule;
}

export function subscribeLearnedRecoveryRules(
  orgId: string,
  applicationId: string,
  onRules: (rules: Record<string, LearnedRecoveryRule>) => void
): Unsubscribe {
  if (!primaryDb || !orgId || !applicationId) return () => undefined;
  return onSnapshot(
    doc(primaryDb, 'organizations', orgId, 'aiLearning', applicationId),
    (snap) => {
      if (!snap.exists()) {
        onRules({});
        return;
      }
      const data = snap.data() as { rules?: Record<string, LearnedRecoveryRule> };
      onRules(data.rules || {});
    }
  );
}

export function verifyFirestoreRecoverySnapshot(
  telemetry: SimulatorTelemetryDoc | null
): VerificationOutcome {
  if (!telemetry) return 'inconclusive';
  const statusStr = String(telemetry.status || '').toLowerCase();
  const deps = Object.values(telemetry.dependencies || {});
  const depsOk = deps.length > 0 ? deps.every((s) => String(s).toLowerCase() === 'healthy') : true;
  return evaluateRecoveryVerification({
    freshHealthOk: statusStr === 'healthy',
    freshMetricsOk:
      typeof telemetry.cpuUsagePercent === 'number' || typeof telemetry.averageLatencyMs === 'number',
    dependenciesHealthy: depsOk,
    recurrenceDetected: false,
  });
}
