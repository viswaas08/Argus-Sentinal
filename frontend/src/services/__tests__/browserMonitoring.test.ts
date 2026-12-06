import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeEwma,
  forecastLinearTrend,
  medianAbsoluteDeviation,
  rollingMedian,
  robustZScore,
} from '../analytics/numerical';
import {
  analyzeBrowserIssueAndRecommendRecovery,
  calculatePriority,
  evaluateBrowserDetection,
  evaluateRecoveryVerification,
} from '../intelligence/priorityEngine';
import { BrowserMonitoringScheduler, isValidHttpsEndpoint } from '../monitoring/scheduler';

describe('browser numerical analytics', () => {
  it('computes median, MAD, robust Z-score, and EWMA accurately', () => {
    expect(rollingMedian([10, 20, 30, 40])).toBe(25);
    expect(medianAbsoluteDeviation([10, 12, 11, 13, 12])).toBe(1);
    const z = robustZScore(50, [10, 12, 11, 13, 12]);
    expect(z).not.toBeNull();
    expect(z!).toBeGreaterThan(20);
    expect(computeEwma([10, 20, 30], 0.5)).toBe(22.5);
  });

  it('returns unavailable forecast when history has fewer than 4 samples', () => {
    const res = forecastLinearTrend([100, 110, 120], 3);
    expect(res.available).toBe(false);
    expect(res.predictedValue).toBeNull();
    expect(res.reason).toContain('3/4');

    const ok = forecastLinearTrend([100, 110, 120, 130], 2);
    expect(ok.available).toBe(true);
    expect(ok.predictedValue).toBe(150);
  });
});

describe('browser intelligence & priority formula', () => {
  it('preserves P = 0.40S + 0.35B + 0.25U and P1-P5 bands', () => {
    const p1 = calculatePriority(5, 5, 4);
    expect(p1.score).toBe(4.75);
    expect(p1.band).toBe('P1');

    const p3 = calculatePriority(3, 3, 2);
    expect(p3.score).toBe(2.75);
    expect(p3.band).toBe('P3');

    const esc = calculatePriority(1, 1, 1, 'confirmed_data_loss');
    expect(esc.band).toBe('P1');
    expect(esc.escalated).toBe(true);
  });

  it('correlates dependency failures and verifies recovery independently', () => {
    const det = evaluateBrowserDetection('app-1', 'averageLatencyMs', 120, [110, 115, 118], {
      database: 'unhealthy',
    });
    expect(det.anomalous).toBe(true);
    expect(det.unhealthyDependencies).toEqual(['database']);

    expect(
      evaluateRecoveryVerification({
        freshHealthOk: true,
        freshMetricsOk: true,
        dependenciesHealthy: true,
        recurrenceDetected: false,
      })
    ).toBe('successful');
    expect(
      evaluateRecoveryVerification({
        freshHealthOk: true,
        freshMetricsOk: true,
        dependenciesHealthy: true,
        recurrenceDetected: true,
      })
    ).toBe('recurrence_detected');
    expect(
      evaluateRecoveryVerification({
        freshHealthOk: false,
        freshMetricsOk: true,
        dependenciesHealthy: true,
        recurrenceDetected: false,
      })
    ).toBe('failed');
  });
});

describe('BrowserMonitoringScheduler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects non-HTTPS endpoints and handles CORS, 429, and missing metrics honestly', async () => {
    expect(isValidHttpsEndpoint('http://localhost:8080')).toBe(false);
    expect(isValidHttpsEndpoint('https://app1.example.com')).toBe(true);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'healthy',
            dependencies: { database: 'healthy' },
            metrics: { requestRate: 42 }, // missing metrics stay null
          }),
          { status: 200 }
        )
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response('rate limited', { status: 429, headers: { 'Retry-After': '15' } })
      );
    vi.stubGlobal('fetch', fetchMock);

    const scheduler = new BrowserMonitoringScheduler();
    scheduler.start('org-1', [
      {
        applicationId: 'app-1',
        displayName: 'App 1',
        baseUrl: 'https://app1.example.com',
        healthPath: '/api/monitoring/health',
        metricsPath: '/api/monitoring/metrics',
        enabled: true,
      },
      {
        applicationId: 'app-2',
        displayName: 'App 2',
        baseUrl: 'https://app2.example.com',
        healthPath: '/api/monitoring/health',
        metricsPath: '/api/monitoring/metrics',
        enabled: true,
      },
      {
        applicationId: 'app-3',
        displayName: 'App 3',
        baseUrl: 'https://app3.example.com',
        healthPath: '/api/monitoring/health',
        metricsPath: '/api/monitoring/metrics',
        enabled: true,
      },
    ]);

    await scheduler.pollAllTargets();
    const status = scheduler.getStatus();
    expect(status.aiProviderAvailable).toBe(false);
    expect(status.targets['app-1'].state).toBe('healthy');
    expect(status.targets['app-1'].metrics.requestRate).toBe(42);
    expect(status.targets['app-1'].metrics.errorRate).toBeNull();
    expect(status.targets['app-2'].corsRestricted).toBe(true);
    expect(status.targets['app-2'].state).toBe('connection_error');
    expect(status.targets['app-3'].lastError).toContain('429');

    scheduler.stop();
    expect(scheduler.getStatus().sessionState).toBe('stopped');
  });

  it('produces deterministic issue analysis and human-approved recovery recommendations without AI', () => {
    const det = evaluateBrowserDetection('app-1', 'averageLatencyMs', 120, [110, 115, 118], {
      database: 'unhealthy',
    });
    const analysis = analyzeBrowserIssueAndRecommendRecovery({
      applicationId: 'app-1',
      displayName: 'App 1',
      state: 'degraded',
      lastHttpStatus: 200,
      lastError: null,
      corsRestricted: false,
      dependencies: { database: 'unhealthy' },
      anomaly: det,
    });
    expect(analysis).not.toBeNull();
    expect(analysis?.generatedBy).toBe('deterministic_browser_engine');
    expect(analysis?.recommendations[0].operationId).toBe('verify_dependency_connectivity');
    expect(analysis?.recommendations[0].requiresHumanApproval).toBe(true);
    expect(analysis?.recommendations[0].executionEnabled).toBe(false);
  });
});
