import { forecastLinearTrend, type ForecastResult } from '../analytics/numerical';
import {
  analyzeBrowserIssueAndRecommendRecovery,
  evaluateBrowserDetection,
  type BrowserAnomalyResult,
  type BrowserIssueAnalysis,
} from '../intelligence/priorityEngine';
import { TabCoordinator } from './tabCoordinator';

export interface MonitoredAppTarget {
  applicationId: string;
  displayName: string;
  baseUrl: string;
  healthPath: string;
  metricsPath: string;
  statusPath?: string;
  dependenciesPath?: string;
  eventsPath?: string;
  healthIntervalMs?: number;
  metricsIntervalMs?: number;
  timeoutMs?: number;
  enabled: boolean;
}

export interface DatabaseConnectionSnapshot {
  databaseName: string | null;
  databaseType: string | null;
  status: string | null;
  connectionStatus: string | null;
  responseTimeMs: number | null;
  poolConfigured: boolean;
  maxConnections: number | null;
  activeConnections: number | null;
  idleConnections: number | null;
  pendingConnections: number | null;
  availableConnections: number | null;
  connectionUtilizationPercent: number | null;
  connectionWaitTimeMs: number | null;
  connectionTimeoutCount: number | null;
  connectionErrorCount: number | null;
}

export interface TargetPollSnapshot {
  applicationId: string;
  displayName: string;
  state: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'connection_error';
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  estimatedNextPollAt: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  corsRestricted: boolean;
  latencyMs: number | null;
  clientObservedResponseTimeMs: number | null;
  applicationReportedResponseTimeMs: number | null;
  p50ResponseTimeMs: number | null;
  p95ResponseTimeMs: number | null;
  p99ResponseTimeMs: number | null;
  availabilityPercent: number | null;
  errorRatePercent: number | null;
  database?: DatabaseConnectionSnapshot | null;
  metrics: Record<string, number | null>;
  dependencies: Record<string, string>;
  prediction: ForecastResult | null;
  anomaly: BrowserAnomalyResult | null;
  issueAnalysis?: BrowserIssueAnalysis | null;
}

export interface SchedulerStatus {
  sessionState: 'running' | 'paused_background' | 'stopped';
  isLeaderTab: boolean;
  visibilityState: string;
  aiProviderAvailable: false;
  aiDisabledReason: string;
  analyticsAvailable: true;
  targets: Record<string, TargetPollSnapshot>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
const DEFAULT_HEALTH_INTERVAL_MS = 30_000;

export function isValidHttpsEndpoint(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export class BrowserMonitoringScheduler {
  private readonly coordinator = new TabCoordinator();
  private orgId: string | null = null;
  private targets: MonitoredAppTarget[] = [];
  private snapshots: Record<string, TargetPollSnapshot> = {};
  private metricHistories: Record<string, number[]> = {};
  private inFlight = new Map<string, Promise<TargetPollSnapshot>>();
  private backoffMs: Record<string, number> = {};
  private timers: number[] = [];
  private sessionState: SchedulerStatus['sessionState'] = 'stopped';
  private listeners = new Set<(status: SchedulerStatus) => void>();
  private onTelemetryCb?: (snapshot: TargetPollSnapshot) => void;
  private visibilityHandler?: () => void;
  private unloadHandler?: () => void;

  subscribe(listener: (status: SchedulerStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): SchedulerStatus {
    return {
      sessionState: this.sessionState,
      isLeaderTab: this.coordinator.isLeader,
      visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'visible',
      aiProviderAvailable: false,
      aiDisabledReason: 'Disabled in browser-only mode: no browser-safe public AdaptationLabs client credential',
      analyticsAvailable: true,
      targets: { ...this.snapshots },
    };
  }

  private emit(): void {
    const status = this.getStatus();
    for (const listener of this.listeners) {
      listener(status);
    }
  }

  start(
    orgId: string,
    targets: MonitoredAppTarget[],
    onTelemetry?: (snapshot: TargetPollSnapshot) => void
  ): void {
    this.stop();
    this.orgId = orgId;
    this.targets = targets.filter((t) => t.enabled);
    this.onTelemetryCb = onTelemetry;
    this.sessionState =
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
        ? 'paused_background'
        : 'running';

    for (const target of this.targets) {
      this.snapshots[target.applicationId] = this.snapshots[target.applicationId] || {
        applicationId: target.applicationId,
        displayName: target.displayName,
        state: 'unknown',
        lastAttemptAt: null,
        lastSuccessAt: null,
        estimatedNextPollAt: null,
        lastHttpStatus: null,
        lastError: null,
        corsRestricted: false,
        latencyMs: null,
        clientObservedResponseTimeMs: null,
        applicationReportedResponseTimeMs: null,
        p50ResponseTimeMs: null,
        p95ResponseTimeMs: null,
        p99ResponseTimeMs: null,
        availabilityPercent: null,
        errorRatePercent: null,
        database: null,
        metrics: {},
        dependencies: {},
        prediction: null,
        anomaly: null,
      };
    }

    this.coordinator.start(
      orgId,
      (msg) => {
        if (msg.type === 'poll_snapshot' && !this.coordinator.isLeader) {
          const snap = msg.payload as TargetPollSnapshot;
          this.snapshots[snap.applicationId] = snap;
          this.emit();
        }
      },
      (isLeader) => {
        if (isLeader && this.sessionState === 'running') {
          void this.pollAllTargets();
        }
        this.emit();
      }
    );

    if (typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        this.sessionState = document.visibilityState === 'hidden' ? 'paused_background' : 'running';
        this.emit();
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (typeof window !== 'undefined') {
      this.unloadHandler = () => this.stop();
      window.addEventListener('beforeunload', this.unloadHandler);
    }

    const timerId = window.setInterval(() => {
      if (this.coordinator.isLeader && this.sessionState === 'running') {
        void this.pollAllTargets();
      }
    }, DEFAULT_HEALTH_INTERVAL_MS);
    this.timers.push(timerId);

    this.emit();
  }

  stop(): void {
    for (const id of this.timers) {
      window.clearInterval(id);
    }
    this.timers = [];
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    if (this.unloadHandler && typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.unloadHandler);
    }
    this.coordinator.stop(this.orgId || undefined);
    this.sessionState = 'stopped';
    this.emit();
  }

  async pollAllTargets(): Promise<void> {
    await Promise.all(this.targets.map((t) => this.pollTarget(t)));
  }

  async pollTarget(target: MonitoredAppTarget): Promise<TargetPollSnapshot> {
    const key = `${target.applicationId}::poll`;
    const activePromise = this.inFlight.get(key);
    if (activePromise) {
      return activePromise;
    }
    const promise = this._executePollTarget(target, key).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  private async _executePollTarget(
    target: MonitoredAppTarget,
    key: string
  ): Promise<TargetPollSnapshot> {
    const existing = this.snapshots[target.applicationId];
    const now = Date.now();
    const interval = target.healthIntervalMs || DEFAULT_HEALTH_INTERVAL_MS;
    if (!isValidHttpsEndpoint(target.baseUrl)) {
      const invalidSnap: TargetPollSnapshot = {
        ...existing,
        applicationId: target.applicationId,
        displayName: target.displayName,
        state: 'connection_error',
        lastAttemptAt: now,
        estimatedNextPollAt: now + interval,
        lastError: 'Only https:// endpoints are allowed for browser-session monitoring.',
        corsRestricted: false,
      };
      this.snapshots[target.applicationId] = invalidSnap;
      this.emit();
      return invalidSnap;
    }

    const started = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(),
      target.timeoutMs || DEFAULT_TIMEOUT_MS
    );

    try {
      const healthUrl = `${target.baseUrl.replace(/\/+$/, '')}/${target.healthPath.replace(/^\/+/, '')}`;
      const resp = await fetch(healthUrl, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'error',
      });
      const text = await resp.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        throw new Error('Response exceeded 1 MiB browser safety limit.');
      }

      if (resp.status === 429) {
        const retryAfterSec = Number(resp.headers.get('Retry-After') || '30');
        const waitMs = Math.min(Math.max(retryAfterSec, 1) * 1000, 120_000);
        this.backoffMs[key] = waitMs;
        throw new Error(`HTTP 429 Rate Limited (Retry-After ${retryAfterSec}s)`);
      }

      const data = JSON.parse(text) as Record<string, unknown>;
      const latencyMs = Math.round(performance.now() - started);
      const rawDeps = (data.dependencies as Record<string, string>) || {};
      const rawMetrics = (data.metrics as Record<string, unknown>) || {};

      // Never replace missing metrics with 0 — preserve null
      const numericMetrics: Record<string, number | null> = {};
      for (const metricName of ['requestRate', 'errorRate', 'averageLatencyMs', 'p95LatencyMs']) {
        const val = rawMetrics[metricName];
        numericMetrics[metricName] = typeof val === 'number' && Number.isFinite(val) ? val : null;
      }

      const trackedLatency = numericMetrics.averageLatencyMs ?? latencyMs;
      const hist = this.metricHistories[target.applicationId] || [];
      const anomaly = evaluateBrowserDetection(
        target.applicationId,
        'averageLatencyMs',
        trackedLatency,
        hist,
        rawDeps,
        1500
      );
      const nextHist = [...hist, trackedLatency].slice(-50);
      this.metricHistories[target.applicationId] = nextHist;
      const prediction = forecastLinearTrend(nextHist, 3);

      const appStatusStr = String(data.status || '').toLowerCase();
      const state: TargetPollSnapshot['state'] =
        !resp.ok || appStatusStr === 'unhealthy'
          ? 'unhealthy'
          : anomaly.anomalous || appStatusStr === 'degraded'
          ? 'degraded'
          : 'healthy';

      const issueAnalysis = analyzeBrowserIssueAndRecommendRecovery({
        applicationId: target.applicationId,
        displayName: target.displayName,
        state,
        lastHttpStatus: resp.status,
        lastError: resp.ok ? null : `HTTP ${resp.status}`,
        corsRestricted: false,
        dependencies: rawDeps,
        anomaly,
      });

      // Optional /api/monitoring/response-times & /api/monitoring/database (fail-soft)
      const baseClean = target.baseUrl.replace(/\/+$/, '');
      let appReportedMs: number | null = null;
      let p50Ms: number | null = null;
      let p95Ms: number | null = null;
      let p99Ms: number | null = null;
      let availabilityPct: number | null = null;
      let errorRatePct: number | null = null;
      let dbSnap: DatabaseConnectionSnapshot | null = null;

      try {
        const rtResp = await fetch(`${baseClean}/api/monitoring/response-times`, {
          method: 'GET',
          signal: controller.signal,
          redirect: 'error',
        });
        if (rtResp.ok) {
          const rtJson = (await rtResp.json()) as Record<string, unknown>;
          const rtData = (rtJson.data as Record<string, unknown>) || {};
          const items = (rtData.responseTimes as Array<Record<string, unknown>>) || [];
          if (items[0]) {
            const first = items[0];
            appReportedMs = typeof first.averageResponseTimeMs === 'number' ? first.averageResponseTimeMs : null;
            p50Ms = typeof first.p50ResponseTimeMs === 'number' ? first.p50ResponseTimeMs : null;
            p95Ms = typeof first.p95ResponseTimeMs === 'number' ? first.p95ResponseTimeMs : null;
            p99Ms = typeof first.p99ResponseTimeMs === 'number' ? first.p99ResponseTimeMs : null;
            availabilityPct = typeof first.availabilityPercent === 'number' ? first.availabilityPercent : null;
            errorRatePct = typeof first.errorRatePercent === 'number' ? first.errorRatePercent : null;
          }
        }
      } catch {
        // Endpoint optional or unavailable
      }

      try {
        const dbResp = await fetch(`${baseClean}/api/monitoring/database`, {
          method: 'GET',
          signal: controller.signal,
          redirect: 'error',
        });
        if (dbResp.ok) {
          const dbJson = (await dbResp.json()) as Record<string, unknown>;
          const dbData = (dbJson.data as Record<string, unknown>) || {};
          const rawDb = (dbData.database as Record<string, unknown>) || {};
          const pool = (rawDb.pool as Record<string, unknown>) || {};
          const poolConfigured = Boolean(pool.poolConfigured);
          dbSnap = {
            databaseName: typeof rawDb.databaseName === 'string' ? rawDb.databaseName : null,
            databaseType: typeof rawDb.databaseType === 'string' ? rawDb.databaseType : null,
            status: typeof rawDb.status === 'string' ? rawDb.status : null,
            connectionStatus: typeof rawDb.connectionStatus === 'string' ? rawDb.connectionStatus : null,
            responseTimeMs: typeof rawDb.responseTimeMs === 'number' ? rawDb.responseTimeMs : null,
            poolConfigured,
            maxConnections: poolConfigured && typeof pool.maxConnections === 'number' ? pool.maxConnections : null,
            activeConnections: poolConfigured && typeof pool.activeConnections === 'number' ? pool.activeConnections : null,
            idleConnections: poolConfigured && typeof pool.idleConnections === 'number' ? pool.idleConnections : null,
            pendingConnections: poolConfigured && typeof pool.pendingConnections === 'number' ? pool.pendingConnections : null,
            availableConnections: poolConfigured && typeof pool.availableConnections === 'number' ? pool.availableConnections : null,
            connectionUtilizationPercent:
              poolConfigured && typeof pool.connectionUtilizationPercent === 'number'
                ? pool.connectionUtilizationPercent
                : null,
            connectionWaitTimeMs:
              poolConfigured && typeof pool.connectionWaitTimeMs === 'number' ? pool.connectionWaitTimeMs : null,
            connectionTimeoutCount:
              poolConfigured && typeof pool.connectionTimeoutCount === 'number'
                ? pool.connectionTimeoutCount
                : null,
            connectionErrorCount:
              poolConfigured && typeof pool.connectionErrorCount === 'number' ? pool.connectionErrorCount : null,
          };
        }
      } catch {
        // Endpoint optional or unavailable
      }

      this.backoffMs[key] = 0;
      const snap: TargetPollSnapshot = {
        applicationId: target.applicationId,
        displayName: target.displayName,
        state,
        lastAttemptAt: now,
        lastSuccessAt: resp.ok ? now : existing?.lastSuccessAt ?? null,
        estimatedNextPollAt: now + interval,
        lastHttpStatus: resp.status,
        lastError: resp.ok ? null : `HTTP ${resp.status}`,
        corsRestricted: false,
        latencyMs,
        clientObservedResponseTimeMs: latencyMs,
        applicationReportedResponseTimeMs: appReportedMs,
        p50ResponseTimeMs: p50Ms,
        p95ResponseTimeMs: p95Ms,
        p99ResponseTimeMs: p99Ms,
        availabilityPercent: availabilityPct,
        errorRatePercent: errorRatePct,
        database: dbSnap,
        metrics: numericMetrics,
        dependencies: rawDeps,
        prediction,
        anomaly,
        issueAnalysis,
      };
      this.snapshots[target.applicationId] = snap;
      if (this.orgId) {
        this.coordinator.broadcast({
          type: 'poll_snapshot',
          tabId: this.coordinator.id,
          orgId: this.orgId,
          payload: snap,
        });
      }
      this.onTelemetryCb?.(snap);
      this.emit();
      return snap;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      const isCorsOrNetwork = err instanceof TypeError;
      const prevBackoff = this.backoffMs[key] || 5000;
      const nextBackoff = Math.min(prevBackoff * 2 + Math.floor(Math.random() * 500), 120_000);
      this.backoffMs[key] = nextBackoff;

      const lastErrorMsg = isCorsOrNetwork
        ? 'Browser fetch blocked by CORS or unreachable HTTPS origin.'
        : msg;
      const failSnap: TargetPollSnapshot = {
        ...existing,
        applicationId: target.applicationId,
        displayName: target.displayName,
        state: 'connection_error',
        lastAttemptAt: now,
        estimatedNextPollAt: now + nextBackoff,
        lastError: lastErrorMsg,
        corsRestricted: isCorsOrNetwork,
        issueAnalysis: analyzeBrowserIssueAndRecommendRecovery({
          applicationId: target.applicationId,
          displayName: target.displayName,
          state: 'connection_error',
          lastHttpStatus: existing?.lastHttpStatus ?? null,
          lastError: lastErrorMsg,
          corsRestricted: isCorsOrNetwork,
          dependencies: existing?.dependencies || {},
          anomaly: existing?.anomaly ?? null,
        }),
      };
      this.snapshots[target.applicationId] = failSnap;
      this.emit();
      return failSnap;
    } finally {
      window.clearTimeout(timer);
    }
  }
}

export const browserMonitoringScheduler = new BrowserMonitoringScheduler();
