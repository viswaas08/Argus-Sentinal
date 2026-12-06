import { describe, expect, it } from 'vitest';
import {
  analyzeSimulatorTelemetry,
  defaultDesignatedApiKey,
  hashSimulatorApiKey,
  selectLearnedRecoveryAction,
  verifyFirestoreRecoverySnapshot,
} from '../simulators/firestoreBridge';

describe('Firestore simulator bridge', () => {
  it('analyzes live simulator telemetry and recommends recovery when dependencies fail', () => {
    const analyzed = analyzeSimulatorTelemetry(
      'kernelwatch-linux',
      'KernelWatch — Linux Simulator',
      {
        applicationId: 'kernelwatch-linux',
        status: 'degraded',
        simulationMode: true,
        cpuUsagePercent: 88,
        averageLatencyMs: 1240,
        dependencies: { database: 'unhealthy' },
      },
      [180, 190, 210, 220]
    );
    expect(analyzed.anomaly?.anomalous).toBe(true);
    expect(analyzed.prediction?.available).toBe(true);
    expect(analyzed.issueAnalysis).not.toBeNull();
    expect(analyzed.issueAnalysis?.recommendations[0].operationId).toBe(
      'verify_dependency_connectivity'
    );
  });

  it('verifies recovery outcome independently from updated Firestore telemetry', () => {
    expect(verifyFirestoreRecoverySnapshot(null)).toBe('inconclusive');
    expect(
      verifyFirestoreRecoverySnapshot({
        applicationId: 'windows-health-simulator',
        status: 'healthy',
        cpuUsagePercent: 32,
        dependencies: { database: 'healthy' },
      })
    ).toBe('successful');
    expect(
      verifyFirestoreRecoverySnapshot({
        applicationId: 'infrapulse-simulator',
        status: 'unhealthy',
        cpuUsagePercent: 95,
        dependencies: { database: 'unhealthy' },
      })
    ).toBe('failed');
  });

  it('hashes designated simulator API keys and selects learned recovery actions', async () => {
    const k1 = defaultDesignatedApiKey('kernelwatch-linux');
    const h1 = await hashSimulatorApiKey(k1);
    const h2 = await hashSimulatorApiKey(k1);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);

    const learned = selectLearnedRecoveryAction(
      {
        'db-pool-exhaustion': {
          problemKey: 'db-pool-exhaustion',
          preferredActionId: 'reconnect-simulated-database',
          successCount: 3,
          failureCount: 0,
          confidenceScore: 1,
          lastUpdatedAt: '2026-12-06T02:00:00Z',
        },
      },
      'db-pool-exhaustion',
      'restart-simulated-service'
    );
    expect(learned.learned).toBe(true);
    expect(learned.actionId).toBe('reconnect-simulated-database');
    expect(learned.confidenceScore).toBe(1);
  });
});
