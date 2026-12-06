import { describe, expect, it } from 'vitest';
import { buildIncidentFingerprint } from '../intelligence/incidentRecorder';

describe('incidentRecorder fingerprinting', () => {
  it('produces deterministic tenant-scoped incident fingerprints', () => {
    const fp1 = buildIncidentFingerprint('org-1', 'kernelwatch-linux', 'CPU-Runaway-Spike');
    const fp2 = buildIncidentFingerprint('org-1', 'kernelwatch-linux', ' cpu-runaway-spike ');
    const fpOtherTenant = buildIncidentFingerprint('org-2', 'kernelwatch-linux', 'cpu-runaway-spike');

    expect(fp1).toBe('org-1::kernelwatch-linux::cpu-runaway-spike');
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpOtherTenant);
  });
});
