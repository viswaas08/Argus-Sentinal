import React, { useState } from 'react';
import { CheckCircle2, KeyRound, ShieldAlert } from 'lucide-react';
import { invokeHostIpc, type SystemInfo } from '../services/tauriBridge';

export type MachineEnvironment = 'Development' | 'Testing' | 'Staging' | 'Production';

export interface RegisteredMachineInfo {
  orgId: string;
  orgName: string;
  agentId: string;
  machineName: string;
  environment: MachineEnvironment;
}

export function RegistrationPage({
  systemInfo,
  onRegistered,
}: {
  systemInfo: SystemInfo | null;
  onRegistered: (info: RegisteredMachineInfo) => void;
}) {
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [backendUrl, setBackendUrl] = useState(
    (import.meta.env.VITE_ARGUS_BACKEND_URL || 'https://argus-adaption-ai-proxy.onrender.com').trim()
  );
  const [doneInfo, setDoneInfo] = useState<RegisteredMachineInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleClaimCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = enrollmentCode.trim();
    if (!trimmedCode) {
      setError('Paste the one-time enrollment code generated in the Argus Sentinel web console.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const claimRes = await invokeHostIpc('claim_enrollment', {
        code: trimmedCode,
        backendUrl: backendUrl.trim(),
        hostname: systemInfo?.hostname || 'windows-host',
        osVersion: systemInfo?.os || 'windows',
      });

      const data = (claimRes.data || {}) as {
        claimed?: boolean;
        orgId?: string;
        agentId?: string;
      };
      if (!claimRes.ok || data.claimed !== true || !data.orgId || !data.agentId) {
        const rawErr = (claimRes as unknown as { error?: unknown }).error;
        const msg =
          typeof rawErr === 'string'
            ? rawErr
            : rawErr && typeof rawErr === 'object'
            ? `${(rawErr as { code?: string }).code || 'ERROR'}: ${(rawErr as { message?: string }).message || 'Claim rejected'}`
            : 'Host Agent failed to claim enrollment code.';
        throw new Error(msg);
      }

      const info: RegisteredMachineInfo = {
        orgId: data.orgId,
        orgName: data.orgId,
        agentId: data.agentId,
        machineName: systemInfo?.hostname || data.agentId,
        environment: 'Production',
      };
      setDoneInfo(info);
      onRegistered(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enrollment claim failed.');
    } finally {
      setBusy(false);
    }
  };

  if (doneInfo) {
    return (
      <div className="max-w-xl space-y-4 rounded-xl border border-emerald-500/30 bg-[#161920] p-6 text-slate-100">
        <div className="flex items-center gap-3 text-emerald-400">
          <CheckCircle2 className="h-6 w-6" />
          <h2 className="text-lg font-bold">Machine Enrolled via Canonical Backend</h2>
        </div>
        <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-[#0F1115] p-4 text-xs">
          <div>
            <dt className="text-slate-400">Organization ID</dt>
            <dd className="mt-1 font-mono text-slate-100">{doneInfo.orgId}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Agent ID</dt>
            <dd className="mt-1 font-mono text-slate-100">{doneInfo.agentId}</dd>
          </div>
        </dl>
      </div>
    );
  }

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-100">Enroll Machine</h2>
        <p className="mt-1 text-sm text-slate-400">
          Generate a one-time enrollment code in the Argus Sentinel web console under{' '}
          <strong className="text-slate-200">Fleet → Add Device</strong>, then paste it below.
        </p>
      </div>

      <form
        onSubmit={handleClaimCode}
        className="space-y-4 rounded-xl border border-slate-800 bg-[#161920] p-6"
      >
        <div>
          <label className="block text-xs font-medium text-slate-300">
            One-Time Enrollment Code *
          </label>
          <textarea
            rows={3}
            required
            value={enrollmentCode}
            onChange={(e) => setEnrollmentCode(e.target.value)}
            placeholder="Paste enrollment code from web console..."
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0F1115] px-3 py-2 font-mono text-xs text-slate-100 focus:border-orange-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300">Backend API URL</label>
          <input
            type="url"
            required
            value={backendUrl}
            onChange={(e) => setBackendUrl(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0F1115] px-3 py-2 text-xs text-slate-100 focus:border-orange-500 focus:outline-none"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4" />
          {busy ? 'Claiming Enrollment...' : 'Claim Enrollment Code'}
        </button>
      </form>
    </div>
  );
}
