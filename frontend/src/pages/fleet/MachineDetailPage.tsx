import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowLeft, Ban } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../../lib/firebase';
import { revokeMachineApi } from '../../services/backendApi';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../../components/ui/ExecutiveUI';

type MachineTab = 'overview' | 'performance' | 'services' | 'incidents' | 'logs';

export function MachineDetailPage() {
  const { machineId } = useParams<{ machineId: string }>();
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [tab, setTab] = useState<MachineTab>('overview');
  const [agent, setAgent] = useState<Record<string, unknown> | null>(null);
  const [inventory, setInventory] = useState<Record<string, unknown> | null>(null);
  const [metrics, setMetrics] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (!activeWorkspace || !machineId || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(doc(db, 'organizations', orgId, 'agents', machineId), (s) => {
      setAgent(s.exists() ? { id: s.id, ...s.data() } : null);
    });
    const u2 = onSnapshot(doc(db, 'organizations', orgId, 'machineInventory', machineId), (s) => {
      setInventory(s.exists() ? s.data() : null);
    });
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'metrics'), where('agentId', '==', machineId), limit(20)),
      (s) => setMetrics(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), where('agentId', '==', machineId), limit(30)),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    const unsubs = [u1, u2, u3, u4];
    unsubs.forEach((u) => registerListener(u));
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeWorkspace, machineId, registerListener]);

  const handleRevoke = async () => {
    if (!user || !activeWorkspace || !machineId) return;
    setRevoking(true);
    try {
      await revokeMachineApi(user, activeWorkspace.org.id, machineId);
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to="/app/fleet" className="inline-flex items-center gap-1 text-xs font-semibold text-[#4CAF4F] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Fleet
        </Link>
      </div>

      <PageHeader
        eyebrow="Machine Detail"
        title={String(agent?.name || agent?.hostname || machineId || 'Machine')}
        description={`Host ID: ${machineId} · OS: ${String(agent?.osVersion || 'Pending')} · Agent v${String(agent?.agentVersion || '1.0.10')}`}
        actions={
          <div className="flex items-center gap-2">
            <StatusIndicator
              tone={agent?.status === 'ready' ? 'healthy' : agent?.status === 'offline' ? 'critical' : 'warning'}
              label={String(agent?.status || 'pending')}
            />
            {permissions?.canManageOrgSettings && agent?.status !== 'revoked' && (
              <button
                type="button"
                disabled={revoking}
                onClick={handleRevoke}
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" /> Revoke
              </button>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5E7EB] pb-2">
        {(['overview', 'performance', 'services', 'incidents', 'logs'] as MachineTab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${
              tab === t ? 'bg-[#E8F5E9] text-[#2E7D32]' : 'text-[#717171] hover:bg-[#FFFFFF]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <InfoBox label="Hostname" value={String(inventory?.hostname || agent?.hostname || 'Pending')} />
          <InfoBox label="Architecture" value={String(inventory?.arch || 'x86_64')} />
          <InfoBox label="CPU Cores" value={String(inventory?.cpuCores || '-')} />
          <InfoBox
            label="Memory"
            value={
              inventory?.totalMemoryBytes
                ? `${Math.round(Number(inventory.totalMemoryBytes) / (1024 * 1024 * 1024))} GB`
                : '-'
            }
          />
        </div>
      )}

      {tab === 'performance' && (
        <SectionCard title="Recent Telemetry Readings" subtitle="Synced host CPU, memory, and disk utilization">
          {metrics.length === 0 ? (
            <EmptyState title="No telemetry yet" description="Metrics appear once the Rust agent completes its first sync." />
          ) : (
            <div className="space-y-2 text-xs">
              {metrics.map((m) => (
                <div key={String(m.id)} className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#F5F7FA] px-3 py-2">
                  <span className="font-mono text-[#263238]">{String(m.id)}</span>
                  <span className="text-[#4D4D4D]">
                    CPU: <strong>{Number(m.cpu || 0).toFixed(1)}%</strong> · RAM:{' '}
                    <strong>{Number(m.memory || 0).toFixed(1)}%</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {tab === 'services' && (
        <SectionCard title="Watched Services" subtitle="Services authorized via the elevated UAC helper">
          {Array.isArray(agent?.watchedServices) && agent.watchedServices.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {(agent.watchedServices as string[]).map((svc) => (
                <span key={svc} className="rounded-md bg-[#E8F5E9] px-3 py-1 text-xs font-semibold text-[#2E7D32]">
                  {svc}
                </span>
              ))}
            </div>
          ) : (
            <EmptyState title="No watched services" description="Select watched services in Connection Center or the agent config." />
          )}
        </SectionCard>
      )}

      {tab === 'incidents' && (
        <SectionCard title="Machine Incidents" subtitle="Deterministic incidents detected on this host">
          {incidents.length === 0 ? (
            <EmptyState title="No incidents on this host" description="All local intelligence checks are healthy." />
          ) : (
            <div className="divide-y divide-[#E5E7EB]">
              {incidents.map((inc) => (
                <div key={String(inc.id)} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#263238]">{String(inc.type || inc.id)} · {String(inc.target || '')}</p>
                    <p className="text-[#717171]">Severity: {String(inc.severity || 'P2')}</p>
                  </div>
                  <StatusIndicator
                    tone={inc.status === 'resolved' ? 'healthy' : 'critical'}
                    label={String(inc.status || 'open')}
                  />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {tab === 'logs' && (
        <SectionCard title="Agent & Diagnostic Logs" subtitle="Use Logs & Diagnostics for full-fleet log bundles">
          <Link to="/app/diagnostics" className="text-xs font-semibold text-[#4CAF4F] hover:underline">
            Open Centralized Diagnostics →
          </Link>
        </SectionCard>
      )}
    </div>
  );
}

function InfoBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
      <p className="text-xs text-[#717171]">{label}</p>
      <p className="mt-1 text-base font-bold text-[#263238]">{value}</p>
    </div>
  );
}
