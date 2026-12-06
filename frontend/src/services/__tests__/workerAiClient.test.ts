import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkAiWorkerHealth,
  prioritizeIncidentWithAdaptationAi,
  requestAdaptationAiAnalysis,
  setAiWorkerUrl,
} from '../ai/workerAiClient';

describe('workerAiClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects non-HTTPS worker URLs', async () => {
    expect(() => setAiWorkerUrl('http://localhost:8787')).toThrow(/https:\/\//);
    await expect(checkAiWorkerHealth('http://insecure.workers.dev')).rejects.toThrow(/https:\/\//);
  });

  it('calls Worker /health and /api/ai/analyze cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, available: true, provider: 'adaption-labs', model: 'gemma-4-26b-a4b-it' }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            model: 'gemma-4-26b-a4b-it',
            analysis: {
              probableRootCause: 'DB pool exhausted',
              predictedRisk: 'high',
              recommendedActionId: 'reconnect-simulated-database',
              reason: 'Pool active=50/50',
              confidence: 0.91,
            },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const h = await checkAiWorkerHealth('https://argus-ai.example.workers.dev/');
    expect(h.available).toBe(true);
    expect(h.model).toBe('gemma-4-26b-a4b-it');

    const res = await requestAdaptationAiAnalysis({
      workerUrl: 'https://argus-ai.example.workers.dev',
      applicationId: 'kernelwatch-linux',
      telemetry: { cpuUsagePercent: 93, dependencies: { database: 'unhealthy' } },
    });
    expect(res.analysis.recommendedActionId).toBe('reconnect-simulated-database');
    expect(res.analysis.predictedRisk).toBe('high');
  });

  it('prioritizes incidents via Adaptation AI with explicit factors', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          model: 'gemma-4-26b-a4b-it',
          analysis: {
            probableRootCause: 'Database pool saturation',
            predictedRisk: 'high',
            priorityBand: 'P1',
            priorityScore: 4.8,
            severity: 5,
            businessImpact: 5,
            urgency: 4,
            priorityReason: 'Critical DB outage blocking all requests',
            recommendedActionId: 'reconnect-simulated-database',
            reason: 'Pool active=50/50',
            confidence: 0.94,
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const p = await prioritizeIncidentWithAdaptationAi({
      workerUrl: 'https://argus-ai.example.workers.dev',
      applicationId: 'kernelwatch-linux',
      telemetry: { status: 'unhealthy', averageLatencyMs: 1800 },
      evidence: ['Database pool exhausted'],
    });
    expect(p.priorityBand).toBe('P1');
    expect(p.priorityScore).toBe(4.8);
    expect(p.severity).toBe(5);
    expect(p.prioritizedBy).toBe('adaptation_ai');
  });
});
