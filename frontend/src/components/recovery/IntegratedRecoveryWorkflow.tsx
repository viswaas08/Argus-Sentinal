import { useState } from 'react';
import {
  CheckCircle2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import {
  acknowledgeIncidentApi,
  approveIncidentRestartApi,
} from '../../services/backendApi';

export interface RecoveryTargetApp {
  id: string;
  displayName: string;
  agentId?: string;
  target?: string;
  endpointUrl?: string;
}

export interface IntegratedRecoveryIncident {
  id: string;
  title?: string;
  agentId?: string;
  applicationId?: string;
  target?: string;
  status?: string;
  severity?: string;
  recommendedActionId?: string;
}

const STAGES = [
  '1. Validate target',
  '2. Capability check',
  '3. Select action',
  '4. Preview plan',
  '5. Human approval',
  '6. Agent execution',
  '7. 30s Verification',
];

export function IntegratedRecoveryWorkflow({
  incident,
  app,
  onResolved,
}: {
  incident: IntegratedRecoveryIncident;
  app?: RecoveryTargetApp | null;
  onResolved?: () => void;
}) {
  const { user } = useAuth();
  const { activeWorkspace, permissions } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const targetAgentId = incident.agentId || app?.agentId || incident.applicationId || '';
  const targetService = incident.target || app?.target || 'Spooler';

  const [step, setStep] = useState<number>(() => {
    if (incident.status === 'resolved') return 7;
    if (incident.status === 'verifying') return 7;
    if (incident.status === 'executing' || incident.status === 'approved') return 6;
    if (incident.status === 'acknowledged') return 4;
    return 1;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commandId, setCommandId] = useState<string | null>(null);

  const canApprove = Boolean(permissions?.canApproveRecovery || permissions?.canManageOrgSettings);

  const handleAcknowledge = async () => {
    if (!user || !orgId) return;
    setBusy(true);
    setError(null);
    try {
      await acknowledgeIncidentApi(user, orgId, incident.id, 'Acknowledged for recovery');
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge incident');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveRestart = async () => {
    if (!user || !orgId || !targetAgentId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await approveIncidentRestartApi(user, orgId, incident.id, {
        agentId: targetAgentId,
        action: 'restart_service',
        target: targetService,
      });
      setCommandId(res.commandId);
      setStep(6);
      onResolved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve restart command');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-[#262B36] bg-[#161920] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262B36] pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/15 text-[#F97316]">
            <Terminal className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-100">
              7-Stage Deterministic Recovery Workflow
            </h4>
            <p className="text-xs text-slate-400">
              Target: {app?.displayName || targetAgentId || 'Host'} • Service: {targetService}
            </p>
          </div>
        </div>
        <span className="rounded-full border border-[#262B36] bg-[#0F1115] px-2.5 py-1 text-xs font-medium text-slate-200">
          Status: {incident.status || 'open'}
        </span>
      </div>

      {/* Stage Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {STAGES.map((label, idx) => {
          const num = idx + 1;
          const done = step > num || incident.status === 'resolved';
          const active = step === num && incident.status !== 'resolved';
          return (
            <div
              key={label}
              className={`rounded-lg border px-2.5 py-2 text-[11px] font-medium ${
                done
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : active
                  ? 'border-[#F97316] bg-[#0F1115] text-slate-100 ring-1 ring-orange-500/30'
                  : 'border-[#262B36] bg-[#0F1115] text-slate-400'
              }`}
            >
              {label}
            </div>
          );
        })}
      </div>

      {/* Action Panel */}
      <div className="rounded-lg border border-[#262B36] bg-[#0F1115] p-4">
        {incident.status === 'resolved' ? (
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            Incident verified and resolved.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-xs text-slate-300">
              <p className="font-semibold text-slate-100">Previewed Command</p>
              <p className="mt-1 font-mono text-[11px] text-slate-400">
                action=restart_service · agentId={targetAgentId || 'unassigned'} · target={targetService} · expiresIn=300s
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || incident.status !== 'open'}
                onClick={handleAcknowledge}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262B36] bg-[#161920] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E222B] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#F97316]" />
                Acknowledge
              </button>

              <button
                type="button"
                disabled={busy || !canApprove || !targetAgentId}
                onClick={handleApproveRestart}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#EA580C] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {busy ? 'Dispatching...' : 'Approve & Dispatch Restart'}
              </button>
            </div>

            {!canApprove && (
              <p className="flex items-center gap-1.5 text-xs text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                Owner, Admin, or Manager role required to approve remote restarts.
              </p>
            )}
            {commandId && (
              <p className="text-xs text-emerald-400">
                Command queued (<code>{commandId}</code>). Waiting for Rust agent execution &amp; 30s continuous verification.
              </p>
            )}
          </div>
        )}

        {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
      </div>
    </div>
  );
}
