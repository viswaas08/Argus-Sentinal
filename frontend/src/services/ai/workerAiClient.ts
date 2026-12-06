export interface WorkerAiHealth {
  ok: boolean;
  available: boolean;
  provider: string;
  model: string;
}

export interface WorkerAiAnalysis {
  probableRootCause: string;
  predictedRisk: 'low' | 'medium' | 'high';
  recommendedActionId: string;
  reason: string;
  confidence: number;
  priorityBand?: 'P1' | 'P2' | 'P3' | 'P4' | 'P5';
  priorityScore?: number;
  severity?: number;
  businessImpact?: number;
  urgency?: number;
  priorityReason?: string;
}

export interface AdaptationAiPriorityResult {
  priorityBand: 'P1' | 'P2' | 'P3' | 'P4' | 'P5';
  priorityScore: number;
  severity: number;
  businessImpact: number;
  urgency: number;
  priorityReason: string;
  probableRootCause: string;
  recommendedActionId: string;
  prioritizedBy: 'adaptation_ai';
  model: string;
  evidenceFingerprint: string;
  cached?: boolean;
}

export interface WorkerAiUsageEntry {
  id: string;
  timestamp: string;
  action: 'health_check' | 'analyze_incident' | 'generate_error_template' | 'prioritize_incident';
  applicationId: string;
  model: string;
  status: 'success' | 'fallback' | 'error' | 'suppressed';
  latencyMs: number;
  summary: string;
  evidenceFingerprint?: string;
  tokens?: {
    input: number | null;
    output: number | null;
    total: number | null;
  };
}

export interface ErrorMockTemplate {
  name: string;
  status: 'degraded' | 'unhealthy';
  cpuUsagePercent: number;
  memoryUsagePercent: number;
  diskUsagePercent: number;
  averageLatencyMs: number;
  dbStatus: 'healthy' | 'degraded' | 'unhealthy';
  activeScenario: string;
  generatedBy: 'adaptation_ai' | 'local_template_pool';
}

const STORAGE_KEY = 'argus_adaption_worker_url';
const USAGE_LOG_KEY = 'argus_adaption_usage_logs';
const AI_TIMEOUT_MS = 12_000;
const AI_COOLDOWN_MS = 60_000;

const inFlightAiRequests = new Map<string, Promise<unknown>>();
const aiResultCache = new Map<string, { createdAt: number; value: unknown }>();

export function clearAiRuntimeCaches(): void {
  inFlightAiRequests.clear();
  aiResultCache.clear();
}

function bucketPercent(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'na';
  if (n >= 90) return 'crit90';
  if (n >= 75) return 'warn75';
  return 'ok';
}

function bucketLatency(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'na';
  if (n >= 800) return 'high800';
  if (n >= 250) return 'med250';
  return 'ok';
}

/**
 * Deterministic threshold-bucketed fingerprint so routine 1-2% metric jitter
 * does not trigger redundant AdaptationLabs AI calls.
 */
export function buildEvidenceFingerprint(params: {
  applicationId: string;
  telemetry?: Record<string, unknown>;
  evidence?: string[];
}): string {
  const t = params.telemetry || {};
  const status = String(t.status || 'unknown').toLowerCase();
  const scenario = String(t.activeScenario || 'none').toLowerCase();
  const deps = (t.dependencies as Record<string, unknown> | undefined) || {};
  const dbState = String(deps.database || t.databaseStatus || 'unknown').toLowerCase();
  const netState = String(deps.network || 'unknown').toLowerCase();
  const cpuB = bucketPercent(t.cpuUsagePercent);
  const memB = bucketPercent(t.memoryUsagePercent);
  const latB = bucketLatency(t.averageLatencyMs);
  const evNorm = (params.evidence || [])
    .slice(0, 4)
    .map((e) => e.trim().toLowerCase().slice(0, 48))
    .join('|');
  return `${params.applicationId}::${status}::${scenario}::db:${dbState}::net:${netState}::cpu:${cpuB}::mem:${memB}::lat:${latB}::${evNorm}`;
}

/**
 * Constructs a bounded, secret-free telemetry context for LLM calls.
 */
export function buildCompactTelemetryContext(
  telemetry: Record<string, unknown>,
  evidence: string[] = []
): Record<string, unknown> {
  return {
    status: telemetry.status ?? 'unknown',
    activeScenario: telemetry.activeScenario ?? 'none',
    cpuUsagePercent: telemetry.cpuUsagePercent ?? null,
    memoryUsagePercent: telemetry.memoryUsagePercent ?? null,
    diskUsagePercent: telemetry.diskUsagePercent ?? null,
    averageLatencyMs: telemetry.averageLatencyMs ?? null,
    dependencies: telemetry.dependencies ?? {},
    evidence: evidence.slice(0, 8).map((line) => String(line).slice(0, 180)),
  };
}

export function getAiUsageLogs(): WorkerAiUsageEntry[] {
  try {
    const raw = window.localStorage.getItem(USAGE_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WorkerAiUsageEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordAiUsageLog(entry: Omit<WorkerAiUsageEntry, 'id' | 'timestamp'>): void {
  try {
    const next: WorkerAiUsageEntry = {
      ...entry,
      id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    const existing = getAiUsageLogs();
    window.localStorage.setItem(USAGE_LOG_KEY, JSON.stringify([next, ...existing].slice(0, 80)));
  } catch {
    // Ignore storage errors
  }
}

export function getAiUsageSummary() {
  const logs = getAiUsageLogs();
  const successful = logs.filter((l) => l.status === 'success');
  const failed = logs.filter((l) => l.status === 'error');
  const suppressed = logs.filter((l) => l.status === 'suppressed');
  const fallback = logs.filter((l) => l.status === 'fallback');
  const avgLatencyMs =
    successful.length > 0
      ? Math.round(successful.reduce((acc, l) => acc + (l.latencyMs || 0), 0) / successful.length)
      : 0;
  const byAction = logs.reduce<Record<string, number>>((acc, l) => {
    acc[l.action] = (acc[l.action] || 0) + 1;
    return acc;
  }, {});
  return {
    totalRecorded: logs.length,
    successful: successful.length,
    failed: failed.length,
    suppressed: suppressed.length,
    fallback: fallback.length,
    avgLatencyMs,
    lastSuccessAt: successful[0]?.timestamp || null,
    byAction,
  };
}

export function clearAiUsageLogs(): void {
  try {
    window.localStorage.removeItem(USAGE_LOG_KEY);
  } catch {
    // Ignore
  }
  clearAiRuntimeCaches();
}

const FALLBACK_ERROR_TEMPLATES: Array<Omit<ErrorMockTemplate, 'generatedBy'>> = [
  {
    name: 'CPU Runaway Spike',
    status: 'degraded',
    cpuUsagePercent: 94,
    memoryUsagePercent: 76,
    diskUsagePercent: 58,
    averageLatencyMs: 410,
    dbStatus: 'healthy',
    activeScenario: 'cpu-runaway-spike',
  },
  {
    name: 'DB Connection Pool Exhausted',
    status: 'unhealthy',
    cpuUsagePercent: 81,
    memoryUsagePercent: 86,
    diskUsagePercent: 61,
    averageLatencyMs: 1480,
    dbStatus: 'unhealthy',
    activeScenario: 'db-pool-exhausted',
  },
  {
    name: 'Memory Leak Pressure',
    status: 'degraded',
    cpuUsagePercent: 68,
    memoryUsagePercent: 96,
    diskUsagePercent: 55,
    averageLatencyMs: 520,
    dbStatus: 'degraded',
    activeScenario: 'memory-leak-oom-risk',
  },
  {
    name: 'API Gateway Timeout',
    status: 'unhealthy',
    cpuUsagePercent: 52,
    memoryUsagePercent: 64,
    diskUsagePercent: 49,
    averageLatencyMs: 1850,
    dbStatus: 'degraded',
    activeScenario: 'upstream-gateway-timeout',
  },
  {
    name: 'Disk I/O Saturation',
    status: 'degraded',
    cpuUsagePercent: 72,
    memoryUsagePercent: 71,
    diskUsagePercent: 93,
    averageLatencyMs: 790,
    dbStatus: 'degraded',
    activeScenario: 'disk-io-saturation',
  },
  {
    name: 'Packet Loss & Network Jitter',
    status: 'degraded',
    cpuUsagePercent: 47,
    memoryUsagePercent: 58,
    diskUsagePercent: 45,
    averageLatencyMs: 960,
    dbStatus: 'healthy',
    activeScenario: 'network-packet-loss',
  },
];

export async function generateRandomAiErrorTemplate(
  applicationId: string,
  useAi = false
): Promise<ErrorMockTemplate> {
  const workerUrl = useAi ? getAiWorkerUrl() : '';
  const pick = FALLBACK_ERROR_TEMPLATES[Math.floor(Math.random() * FALLBACK_ERROR_TEMPLATES.length)];
  const jitter = (n: number, span: number, max = 99) =>
    Math.max(5, Math.min(max, Math.round(n + (Math.random() * span * 2 - span))));

  const started = performance.now();
  if (workerUrl) {
    try {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
      const resp = await fetch(`${workerUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          applicationId,
          telemetry: {
            requestType: 'generate_random_error_template',
            seedScenario: pick.activeScenario,
          },
        }),
      }).finally(() => globalThis.clearTimeout(timer));
      const data = (await resp.json()) as {
        ok?: boolean;
        model?: string;
        analysis?: { probableRootCause?: string };
      };
      const elapsed = Math.round(performance.now() - started);
      if (resp.ok && data.ok) {
        recordAiUsageLog({
          action: 'generate_error_template',
          applicationId,
          model: data.model || 'gemma-4-26b-a4b-it',
          status: 'success',
          latencyMs: elapsed,
          summary: data.analysis?.probableRootCause || pick.name,
        });
        return {
          ...pick,
          cpuUsagePercent: jitter(pick.cpuUsagePercent, 4),
          memoryUsagePercent: jitter(pick.memoryUsagePercent, 4),
          averageLatencyMs: jitter(pick.averageLatencyMs, 90, 2500),
          generatedBy: 'adaptation_ai',
        };
      }
    } catch {
      // Fall through to deterministic local template pool
    }
  }

  recordAiUsageLog({
    action: 'generate_error_template',
    applicationId,
    model: 'local-deterministic-pool',
    status: 'fallback',
    latencyMs: Math.round(performance.now() - started),
    summary: pick.name,
  });

  return {
    ...pick,
    cpuUsagePercent: jitter(pick.cpuUsagePercent, 4),
    memoryUsagePercent: jitter(pick.memoryUsagePercent, 4),
    averageLatencyMs: jitter(pick.averageLatencyMs, 90, 2500),
    generatedBy: 'local_template_pool',
  };
}

export function getAiWorkerUrl(): string {
  try {
    return (window.localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setAiWorkerUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (clean && !clean.startsWith('https://')) {
    throw new Error('Cloudflare Worker URL must use https://');
  }
  try {
    if (clean) {
      window.localStorage.setItem(STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
  return clean;
}

export async function checkAiWorkerHealth(workerUrl: string): Promise<WorkerAiHealth> {
  const clean = workerUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) {
    throw new Error('Worker URL must start with https://');
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  const resp = await fetch(`${clean}/health`, { signal: controller.signal }).finally(() =>
    globalThis.clearTimeout(timer)
  );
  if (!resp.ok) {
    throw new Error(`Worker health returned HTTP ${resp.status}`);
  }
  return (await resp.json()) as WorkerAiHealth;
}

async function fetchAiWithTimeout(url: string, body: Record<string, unknown>) {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function requestAdaptationAiAnalysis(params: {
  workerUrl: string;
  applicationId: string;
  telemetry: Record<string, unknown>;
  learnedRules?: Record<string, unknown>;
  allowlistedActions?: string[];
  forceRefresh?: boolean;
}): Promise<{ model: string; analysis: WorkerAiAnalysis; evidenceFingerprint: string; cached?: boolean }> {
  const clean = params.workerUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) {
    throw new Error('Worker URL must start with https://');
  }
  const fingerprint = buildEvidenceFingerprint({
    applicationId: params.applicationId,
    telemetry: params.telemetry,
  });
  const cacheKey = `analyze:${params.applicationId}:${fingerprint}`;

  if (!params.forceRefresh) {
    const cached = aiResultCache.get(cacheKey);
    if (cached && Date.now() - cached.createdAt < AI_COOLDOWN_MS) {
      const val = cached.value as { model: string; analysis: WorkerAiAnalysis };
      recordAiUsageLog({
        action: 'analyze_incident',
        applicationId: params.applicationId,
        model: val.model,
        status: 'suppressed',
        latencyMs: 0,
        evidenceFingerprint: fingerprint,
        summary: `Suppressed duplicate analysis (cached within ${Math.round(AI_COOLDOWN_MS / 1000)}s cooldown)`,
      });
      return { ...val, evidenceFingerprint: fingerprint, cached: true };
    }
    const existingFlight = inFlightAiRequests.get(cacheKey);
    if (existingFlight) {
      return (await existingFlight) as {
        model: string;
        analysis: WorkerAiAnalysis;
        evidenceFingerprint: string;
        cached?: boolean;
      };
    }
  }

  const job = (async () => {
    const started = performance.now();
    const compactTelemetry = buildCompactTelemetryContext(params.telemetry);
    const resp = await fetchAiWithTimeout(`${clean}/api/ai/analyze`, {
      applicationId: params.applicationId,
      telemetry: compactTelemetry,
      learnedRules: params.learnedRules || {},
      allowlistedActions: params.allowlistedActions || [
        'restart-simulated-service',
        'reconnect-simulated-database',
      ],
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      model?: string;
      analysis?: WorkerAiAnalysis;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      error?: string;
    };
    const elapsed = Math.round(performance.now() - started);
    if (!resp.ok || !data.ok || !data.analysis || typeof data.analysis.probableRootCause !== 'string') {
      recordAiUsageLog({
        action: 'analyze_incident',
        applicationId: params.applicationId,
        model: data.model || 'gemma-4-26b-a4b-it',
        status: 'error',
        latencyMs: elapsed,
        evidenceFingerprint: fingerprint,
        summary: data.error || `HTTP ${resp.status}`,
      });
      throw new Error(data.error || `Worker analyze failed (HTTP ${resp.status})`);
    }
    const model = data.model || 'gemma-4-26b-a4b-it';
    recordAiUsageLog({
      action: 'analyze_incident',
      applicationId: params.applicationId,
      model,
      status: 'success',
      latencyMs: elapsed,
      evidenceFingerprint: fingerprint,
      tokens: data.usage
        ? {
            input: data.usage.prompt_tokens ?? null,
            output: data.usage.completion_tokens ?? null,
            total: data.usage.total_tokens ?? null,
          }
        : undefined,
      summary: data.analysis.probableRootCause,
    });
    const result = { model, analysis: data.analysis, evidenceFingerprint: fingerprint };
    aiResultCache.set(cacheKey, { createdAt: Date.now(), value: result });
    return result;
  })().finally(() => {
    inFlightAiRequests.delete(cacheKey);
  });

  inFlightAiRequests.set(cacheKey, job);
  return job;
}

function clampMetric(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function bandFromScore(score: number): 'P1' | 'P2' | 'P3' | 'P4' | 'P5' {
  if (score >= 4.5) return 'P1';
  if (score >= 3.5) return 'P2';
  if (score >= 2.5) return 'P3';
  if (score >= 1.5) return 'P4';
  return 'P5';
}

export async function prioritizeIncidentWithAdaptationAi(params: {
  workerUrl: string;
  applicationId: string;
  telemetry: Record<string, unknown>;
  evidence?: string[];
  allowlistedActions?: string[];
  forceRefresh?: boolean;
}): Promise<AdaptationAiPriorityResult> {
  const clean = params.workerUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) {
    throw new Error('Worker URL must start with https://');
  }
  const fingerprint = buildEvidenceFingerprint({
    applicationId: params.applicationId,
    telemetry: params.telemetry,
    evidence: params.evidence,
  });
  const cacheKey = `prioritize:${params.applicationId}:${fingerprint}`;

  if (!params.forceRefresh) {
    const cached = aiResultCache.get(cacheKey);
    if (cached && Date.now() - cached.createdAt < AI_COOLDOWN_MS) {
      const val = cached.value as AdaptationAiPriorityResult;
      recordAiUsageLog({
        action: 'prioritize_incident',
        applicationId: params.applicationId,
        model: val.model,
        status: 'suppressed',
        latencyMs: 0,
        evidenceFingerprint: fingerprint,
        summary: `Suppressed duplicate prioritization (${val.priorityBand}, cached)`,
      });
      return { ...val, cached: true };
    }
    const existingFlight = inFlightAiRequests.get(cacheKey);
    if (existingFlight) {
      return (await existingFlight) as AdaptationAiPriorityResult;
    }
  }

  const job = (async () => {
    const started = performance.now();
    const compactTelemetry = buildCompactTelemetryContext(params.telemetry, params.evidence);
    const resp = await fetchAiWithTimeout(`${clean}/api/ai/analyze`, {
      applicationId: params.applicationId,
      telemetry: {
        requestType: 'prioritize_incident',
        ...compactTelemetry,
      },
      allowlistedActions: params.allowlistedActions || [
        'restart-simulated-service',
        'reconnect-simulated-database',
      ],
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      model?: string;
      analysis?: WorkerAiAnalysis;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      error?: string;
    };
    const elapsed = Math.round(performance.now() - started);
    if (!resp.ok || !data.ok || !data.analysis) {
      recordAiUsageLog({
        action: 'prioritize_incident',
        applicationId: params.applicationId,
        model: data.model || 'gemma-4-26b-a4b-it',
        status: 'error',
        latencyMs: elapsed,
        evidenceFingerprint: fingerprint,
        summary: data.error || `HTTP ${resp.status}`,
      });
      throw new Error(data.error || `Adaptation AI prioritization failed (HTTP ${resp.status})`);
    }

    const a = data.analysis;
    const riskBase = a.predictedRisk === 'high' ? 4 : a.predictedRisk === 'medium' ? 3 : 2;
    const severity = clampMetric(a.severity, 1, 5, riskBase);
    const businessImpact = clampMetric(a.businessImpact, 1, 5, riskBase);
    const urgency = clampMetric(a.urgency, 1, 5, a.predictedRisk === 'high' ? 5 : riskBase);
    const rawScore = Number(a.priorityScore);
    const priorityScore =
      Number.isFinite(rawScore) && rawScore >= 1 && rawScore <= 5
        ? Math.round(rawScore * 100) / 100
        : Math.round((0.4 * severity + 0.35 * businessImpact + 0.25 * urgency) * 100) / 100;
    const validBands = new Set(['P1', 'P2', 'P3', 'P4', 'P5']);
    const priorityBand =
      a.priorityBand && validBands.has(a.priorityBand) ? a.priorityBand : bandFromScore(priorityScore);
    const priorityReason =
      (typeof a.priorityReason === 'string' && a.priorityReason.trim()) ||
      `Adaptation AI (${a.predictedRisk} risk): ${a.reason || a.probableRootCause}`;
    const model = data.model || 'gemma-4-26b-a4b-it';

    recordAiUsageLog({
      action: 'prioritize_incident',
      applicationId: params.applicationId,
      model,
      status: 'success',
      latencyMs: elapsed,
      evidenceFingerprint: fingerprint,
      tokens: data.usage
        ? {
            input: data.usage.prompt_tokens ?? null,
            output: data.usage.completion_tokens ?? null,
            total: data.usage.total_tokens ?? null,
          }
        : undefined,
      summary: `${priorityBand} (${priorityScore.toFixed(2)}) — ${a.probableRootCause}`,
    });

    const out: AdaptationAiPriorityResult = {
      priorityBand,
      priorityScore,
      severity,
      businessImpact,
      urgency,
      priorityReason,
      probableRootCause: a.probableRootCause,
      recommendedActionId: a.recommendedActionId,
      prioritizedBy: 'adaptation_ai',
      model,
      evidenceFingerprint: fingerprint,
    };
    aiResultCache.set(cacheKey, { createdAt: Date.now(), value: out });
    return out;
  })().finally(() => {
    inFlightAiRequests.delete(cacheKey);
  });

  inFlightAiRequests.set(cacheKey, job);
  return job;
}
