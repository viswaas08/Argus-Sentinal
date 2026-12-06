import {
  evaluateRecoveryVerification,
  type VerificationOutcome,
} from '../intelligence/priorityEngine';

export type RecoveryUiState =
  | 'Recommended'
  | 'Awaiting approval'
  | 'Executing'
  | 'Completed'
  | 'Verified'
  | 'Failed';

export interface RecoveryCapability {
  actionId: string;
  displayName: string;
  description: string;
  targetTypes: string[];
  risk: 'low' | 'medium' | 'high';
  requiresApproval: boolean;
  enabled: boolean;
}

export interface RecoveryPreview {
  previewId: string;
  applicationId: string;
  actionId: string;
  targetId: string;
  risk: 'low' | 'medium' | 'high';
  requiresApproval: boolean;
  preconditionsPassed: boolean;
  expectedEffects: string[];
  possibleSideEffects: string[];
  parameters: Record<string, unknown>;
  expiresAt: string;
}

export interface RecoveryExecutionResult {
  executionId: string;
  previewId: string;
  actionId: string;
  targetId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'rejected' | 'cancelled';
  startedAt: string;
  completedAt?: string;
  message: string;
  idempotencyKey: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const idempotencyCache = new Map<string, { payloadHash: string; result: RecoveryExecutionResult }>();

export function clearRecoveryIdempotencyCache(): void {
  idempotencyCache.clear();
}

function stableHash(obj: unknown): string {
  return JSON.stringify(obj);
}

function ensureHttpsUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Recovery API calls require https:// endpoints.');
  }
  return baseUrl.replace(/\/+$/, '');
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: 'error',
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`Malformed JSON from recovery API (HTTP ${resp.status})`);
    }
    if (!resp.ok || parsed.success === false) {
      const errObj = parsed.error as Record<string, unknown> | undefined;
      throw new Error(
        String(errObj?.message || errObj?.code || `Recovery API error HTTP ${resp.status}`)
      );
    }
    return parsed;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function discoverRecoveryCapabilities(
  baseUrl: string,
  headers: Record<string, string> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<RecoveryCapability[]> {
  const clean = ensureHttpsUrl(baseUrl);
  const body = await fetchJsonWithTimeout(
    `${clean}/api/monitoring/recovery/capabilities`,
    { method: 'GET', headers },
    timeoutMs
  );
  const data = (body.data as Record<string, unknown>) || {};
  const list = (data.capabilities || data.actions || []) as RecoveryCapability[];
  return Array.isArray(list) ? list.filter((c) => Boolean(c && c.actionId && c.enabled)) : [];
}

export async function requestRecoveryPreview(
  baseUrl: string,
  params: {
    applicationId: string;
    actionId: string;
    targetId: string;
    parameters?: Record<string, unknown>;
    requestedBy: string;
    supportedCapabilities: RecoveryCapability[];
  },
  headers: Record<string, string> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<RecoveryPreview> {
  const cap = params.supportedCapabilities.find(
    (c) => c.actionId === params.actionId && c.enabled
  );
  if (!cap) {
    throw new Error(`Unsupported or disabled recovery action '${params.actionId}'`);
  }
  const clean = ensureHttpsUrl(baseUrl);
  const body = await fetchJsonWithTimeout(
    `${clean}/api/monitoring/recovery/preview`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        actionId: params.actionId,
        targetId: params.targetId,
        parameters: params.parameters || {},
        requestedBy: params.requestedBy,
      }),
    },
    timeoutMs
  );
  const data = (body.data as Record<string, unknown>) || {};
  return {
    previewId: String(data.previewId || ''),
    applicationId: params.applicationId,
    actionId: String(data.actionId || params.actionId),
    targetId: String(data.targetId || params.targetId),
    risk: (data.risk as RecoveryPreview['risk']) || cap.risk,
    requiresApproval: Boolean(data.requiresApproval ?? true),
    preconditionsPassed: Boolean(data.preconditionsPassed ?? false),
    expectedEffects: Array.isArray(data.expectedEffects) ? (data.expectedEffects as string[]) : [],
    possibleSideEffects: Array.isArray(data.possibleSideEffects)
      ? (data.possibleSideEffects as string[])
      : [],
    parameters: (data.parameters as Record<string, unknown>) || params.parameters || {},
    expiresAt: String(data.expiresAt || ''),
  };
}

export async function executeApprovedRecovery(
  baseUrl: string,
  params: {
    preview: RecoveryPreview;
    approvedByUid: string;
    approvalGrant: string;
    idempotencyKey: string;
  },
  headers: Record<string, string> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<RecoveryExecutionResult> {
  if (!params.approvedByUid.trim()) {
    throw new Error('Explicit human approval UID is required.');
  }
  if (!params.approvalGrant.trim()) {
    throw new Error('Execution disabled: short-lived target-issued approvalGrant is required.');
  }
  if (!params.preview.preconditionsPassed) {
    throw new Error('Recovery preconditions did not pass.');
  }
  const expiresMs = Date.parse(params.preview.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    throw new Error('Recovery preview has expired; request a fresh preview.');
  }

  const payloadSignature = stableHash({
    previewId: params.preview.previewId,
    actionId: params.preview.actionId,
    targetId: params.preview.targetId,
    parameters: params.preview.parameters,
  });

  const cached = idempotencyCache.get(params.idempotencyKey);
  if (cached) {
    if (cached.payloadHash !== payloadSignature) {
      throw new Error('409 IDEMPOTENCY_KEY_REUSED: same idempotencyKey used with different payload.');
    }
    return cached.result;
  }

  const clean = ensureHttpsUrl(baseUrl);
  const body = await fetchJsonWithTimeout(
    `${clean}/api/monitoring/recovery/execute`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': params.idempotencyKey,
        ...headers,
      },
      body: JSON.stringify({
        previewId: params.preview.previewId,
        actionId: params.preview.actionId,
        targetId: params.preview.targetId,
        parameters: params.preview.parameters,
        approvalGrant: params.approvalGrant,
        idempotencyKey: params.idempotencyKey,
        requestedBy: params.approvedByUid,
      }),
    },
    timeoutMs
  );

  const data = (body.data as Record<string, unknown>) || {};
  const result: RecoveryExecutionResult = {
    executionId: String(data.executionId || ''),
    previewId: params.preview.previewId,
    actionId: params.preview.actionId,
    targetId: params.preview.targetId,
    status: (data.status as RecoveryExecutionResult['status']) || 'completed',
    startedAt: String(data.startedAt || new Date().toISOString()),
    completedAt: data.completedAt ? String(data.completedAt) : undefined,
    message: String(data.message || 'Operation finished.'),
    idempotencyKey: params.idempotencyKey,
  };
  idempotencyCache.set(params.idempotencyKey, { payloadHash: payloadSignature, result });
  return result;
}

export async function verifyRecoveryIndependently(
  baseUrl: string,
  headers: Record<string, string> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<{
  outcome: VerificationOutcome;
  freshHealthOk: boolean | null;
  freshMetricsOk: boolean | null;
  dependenciesHealthy: boolean | null;
  checkedAt: string;
}> {
  const clean = ensureHttpsUrl(baseUrl);
  let freshHealthOk: boolean | null = null;
  let freshMetricsOk: boolean | null = null;
  let dependenciesHealthy: boolean | null = null;

  try {
    const h = await fetchJsonWithTimeout(`${clean}/api/monitoring/health`, { method: 'GET', headers }, timeoutMs);
    const d = (h.data as Record<string, unknown>) || {};
    freshHealthOk = String(d.status || '').toLowerCase() === 'healthy';
    const checks = (d.checks as Record<string, string>) || {};
    const checkVals = Object.values(checks);
    dependenciesHealthy =
      checkVals.length > 0 ? checkVals.every((v) => String(v).toLowerCase() === 'healthy') : null;
  } catch {
    freshHealthOk = false;
  }

  try {
    await fetchJsonWithTimeout(`${clean}/api/monitoring/metrics`, { method: 'GET', headers }, timeoutMs);
    freshMetricsOk = true;
  } catch {
    freshMetricsOk = false;
  }

  const outcome = evaluateRecoveryVerification({
    freshHealthOk,
    freshMetricsOk,
    dependenciesHealthy,
    recurrenceDetected: false,
  });

  return {
    outcome,
    freshHealthOk,
    freshMetricsOk,
    dependenciesHealthy,
    checkedAt: new Date().toISOString(),
  };
}
