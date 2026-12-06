import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearRecoveryIdempotencyCache,
  discoverRecoveryCapabilities,
  executeApprovedRecovery,
  requestRecoveryPreview,
  verifyRecoveryIndependently,
  type RecoveryPreview,
} from '../recovery/recoveryClient';

const BASE = 'https://infrapulse.example.com';

describe('Task 1642 recoveryClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearRecoveryIdempotencyCache();
  });

  it('rejects unsupported recovery actions and expired previews', async () => {
    await expect(
      requestRecoveryPreview(BASE, {
        applicationId: 'infrapulse-simulator',
        actionId: 'rm-rf-everything',
        targetId: 'payment-api',
        requestedBy: 'uid-1',
        supportedCapabilities: [
          {
            actionId: 'restart-simulated-service',
            displayName: 'Restart simulated service',
            description: 'Restart',
            targetTypes: ['service'],
            risk: 'medium',
            requiresApproval: true,
            enabled: true,
          },
        ],
      })
    ).rejects.toThrow(/Unsupported/);

    const expiredPreview: RecoveryPreview = {
      previewId: 'prev-1',
      applicationId: 'infrapulse-simulator',
      actionId: 'restart-simulated-service',
      targetId: 'payment-api',
      risk: 'medium',
      requiresApproval: true,
      preconditionsPassed: true,
      expectedEffects: [],
      possibleSideEffects: [],
      parameters: {},
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    };

    await expect(
      executeApprovedRecovery(BASE, {
        preview: expiredPreview,
        approvedByUid: 'uid-1',
        approvalGrant: 'grant-xyz',
        idempotencyKey: 'idem-expired',
      })
    ).rejects.toThrow(/expired/i);
  });

  it('rejects missing human approval or missing short-lived approvalGrant', async () => {
    const validPreview: RecoveryPreview = {
      previewId: 'prev-2',
      applicationId: 'infrapulse-simulator',
      actionId: 'restart-simulated-service',
      targetId: 'payment-api',
      risk: 'medium',
      requiresApproval: true,
      preconditionsPassed: true,
      expectedEffects: ['Restarts service'],
      possibleSideEffects: [],
      parameters: {},
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    };

    await expect(
      executeApprovedRecovery(BASE, {
        preview: validPreview,
        approvedByUid: '',
        approvalGrant: 'grant-xyz',
        idempotencyKey: 'idem-1',
      })
    ).rejects.toThrow(/approval UID/i);

    await expect(
      executeApprovedRecovery(BASE, {
        preview: validPreview,
        approvedByUid: 'uid-1',
        approvalGrant: '',
        idempotencyKey: 'idem-2',
      })
    ).rejects.toThrow(/Execution disabled/i);
  });

  it('enforces idempotency on duplicate execution and rejects payload mutation', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            executionId: 'exec-100',
            status: 'completed',
            startedAt: '2026-12-06T12:00:00Z',
            message: 'Restarted',
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const preview: RecoveryPreview = {
      previewId: 'prev-3',
      applicationId: 'infrapulse-simulator',
      actionId: 'restart-simulated-service',
      targetId: 'payment-api',
      risk: 'medium',
      requiresApproval: true,
      preconditionsPassed: true,
      expectedEffects: [],
      possibleSideEffects: [],
      parameters: { gracePeriodSeconds: 5 },
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    };

    const first = await executeApprovedRecovery(BASE, {
      preview,
      approvedByUid: 'uid-1',
      approvalGrant: 'short-grant',
      idempotencyKey: 'idem-same',
    });
    const duplicate = await executeApprovedRecovery(BASE, {
      preview,
      approvedByUid: 'uid-1',
      approvalGrant: 'short-grant',
      idempotencyKey: 'idem-same',
    });
    expect(first.executionId).toBe('exec-100');
    expect(duplicate.executionId).toBe('exec-100');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(
      executeApprovedRecovery(BASE, {
        preview: { ...preview, targetId: 'other-service' },
        approvedByUid: 'uid-1',
        approvalGrant: 'short-grant',
        idempotencyKey: 'idem-same',
      })
    ).rejects.toThrow(/IDEMPOTENCY_KEY_REUSED/);
  });

  it('handles execution failures and distinguishes Completed from independent Verified/Failed/Partial', async () => {
    const fetchMock = vi
      .fn()
      // discover capabilities
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              capabilities: [
                {
                  actionId: 'restart-simulated-service',
                  displayName: 'Restart',
                  description: 'Restart',
                  targetTypes: ['service'],
                  risk: 'medium',
                  requiresApproval: true,
                  enabled: true,
                },
              ],
            },
          }),
          { status: 200 }
        )
      )
      // verifyRecoveryIndependently #1 -> successful
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: { status: 'healthy', checks: { database: 'healthy' } },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }))
      // verifyRecoveryIndependently #2 -> partially_successful (dependency degraded)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: { status: 'healthy', checks: { database: 'degraded' } },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }))
      // verifyRecoveryIndependently #3 -> failed (health unhealthy)
      .mockResolvedValueOnce(new Response('Server error', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    const caps = await discoverRecoveryCapabilities(BASE);
    expect(caps).toHaveLength(1);

    const v1 = await verifyRecoveryIndependently(BASE);
    expect(v1.outcome).toBe('successful');

    const v2 = await verifyRecoveryIndependently(BASE);
    expect(v2.outcome).toBe('partially_successful');

    const v3 = await verifyRecoveryIndependently(BASE);
    expect(v3.outcome).toBe('failed');
  });
});
