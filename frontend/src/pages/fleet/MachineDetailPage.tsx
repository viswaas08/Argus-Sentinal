import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowLeft, Ban, Edit3, RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../../lib/firebase';
import { reEnrollDeviceApi, revokeMachineApi, updateDeviceApi } from '../../services/backendApi';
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
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [reEnrollCode, setReEnrollCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !machineId || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(doc(db, 'organizations', orgId, 'agents', machineId), (s) => {
      const data = s.exists() ? { id: s.id, ...s.data() } : null;
      setAgent(data);
      if (data && !newName) setNewName(String((data as Record<string, unknown>).name || ''));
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

  const handleRename = async () => {
    if (!user || !activeWorkspace || !machineId || !newName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateDeviceApi(user, activeWorkspace.org.id, machineId, { name: newName.trim() });
      setFeedback('Device name updated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Rename failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReEnroll = async () => {
    if (!user || !activeWorkspace || !machineId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await reEnrollDeviceApi(user, activeWorkspace.org.id, machineId);
      setReEnrollCode(res.code);
      setFeedback('New single-use re-enrollment code generated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Re-enroll failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!user || !activeWorkspace || !machineId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await revokeMachineApi(user, activeWorkspace.org.id, machineId);
      setFeedback('Device revoked and tokens invalidated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Revoke failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to="/app/fleet" className="inline-flex items-center gap-1 text-xs font-semibold text-[#F97316] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Fleet
        </Link>
      </div>

      <PageHeader
        eyebrow="Machine Detail"
        title={String(agent?.name || agent?.hostname || machineId || 'Machine')}
        description={`Host ID: ${machineId} · OS: ${String(agent?.osVersion || 'Pending')} · Agent v${String(agent?.agentVersion || '1.0.10')}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusIndicator
              tone={agent?.status === 'ready' || agent?.status === 'online' ? 'healthy' : agent?.status === 'offline' || agent?.status === 'revoked' ? 'critical' : 'warning'}
              label={String(agent?.status || 'pending')}
            />
            {permissions?.canManageOrgSettings && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReEnroll}
                  className="inline-flex items-center gap-1 rounded-md border border-[#262B36] bg-[#161920] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1E222B] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#F97316]" /> Re-enroll
                </button>
                {agent?.status !== 'revoked' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRevoke}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <Ban className="h-3.5 w-3.5" /> Revoke
                  </button>
                )}
              </>
            )}
          </div>
        }
      />

      {feedback && (
        <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-300">
          {feedback}
        </div>
      )}

      {reEnrollCode && (
        <SectionCard title="Re-Enrollment Code (Shown Once)" subtitle="Paste this code into Connection Center or the agent CLI">
          <p className="break-all rounded-md border border-[#262B36] bg-[#0F1115] p-3 font-mono text-xs text-orange-300">
            {reEnrollCode}
          </p>
        </SectionCard>
      )}

      <div className="flex flex-wrap gap-2 border-b border-[#262B36] pb-2">
        {(['overview', 'performance', 'services', 'incidents', 'logs'] as MachineTab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${
              tab === t ? 'bg-orange-500/15 text-[#F97316]' : 'text-slate-400 hover:bg-[#161920]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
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

          {permissions?.canManageOrgSettings && (
            <SectionCard title="Device Settings" subtitle="Rename device display label">
              <div className="flex flex-wrap gap-2">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Device display name"
                  className="flex-1 rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-1.5 text-sm text-slate-100 focus:border-[#F97316] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !newName.trim()}
                  onClick={handleRename}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#EA580C] disabled:opacity-50"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Save Name
                </button>
              </div>
            </SectionCard>
          )}
        </div>
      )}

      {tab === 'performance' && (
        <div className="space-y-4">
          {Boolean(agent?.latestTelemetry) && (
            <SectionCard title="Live Snapshot" subtitle="Most recent CPU, RAM, high-resource processes, and not-responding apps">
              {(() => {
                const lt = agent?.latestTelemetry as {
                  cpu?: number;
                  memory?: number;
                  topProcesses?: Array<{ pid?: number; name?: string; cpu_percent?: number; memory_bytes?: number }>;
                  hungApps?: Array<{ pid?: number; process_name?: string; window_title?: string }>;
                };
                const procs = lt?.topProcesses || [];
                const hung = lt?.hungApps || [];
                return (
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-4">
                      <InfoBox label="CPU Usage" value={`${Number(lt?.cpu || 0).toFixed(1)}%`} />
                      <InfoBox label="Memory Usage" value={`${Number(lt?.memory || 0).toFixed(1)}%`} />
                      <InfoBox label="Tracked Processes" value={String(procs.length)} />
                      <InfoBox label="Not Responding Apps" value={String(hung.length)} />
                    </div>
                    {hung.length > 0 && (
                      <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                        <p className="font-semibold">Not Responding Apps:</p>
                        {hung.map((h, i) => (
                          <p key={i}>{h.window_title} ({h.process_name}, PID {h.pid})</p>
                        ))}
                      </div>
                    )}
                    {procs.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-[#262B36] text-slate-400">
                            <tr>
                              <th className="py-1.5 pr-3">Process</th>
                              <th className="py-1.5 pr-3">PID</th>
                              <th className="py-1.5 pr-3">CPU %</th>
                              <th className="py-1.5">RAM</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#262B36]">
                            {procs.map((p, i) => (
                              <tr key={`${p.pid ?? i}`}>
                                <td className="py-1.5 pr-3 font-medium text-slate-100">{String(p.name || 'unknown')}</td>
                                <td className="py-1.5 pr-3 font-mono text-slate-400">{String(p.pid || '-')}</td>
                                <td className="py-1.5 pr-3 text-slate-200">{Number(p.cpu_percent || 0).toFixed(1)}%</td>
                                <td className="py-1.5 text-slate-200">
                                  {((Number(p.memory_bytes || 0)) / (1024 * 1024)).toFixed(1)} MB
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}
            </SectionCard>
          )}
          <SectionCard title="Recent Telemetry Readings" subtitle="Synced host CPU, memory, and disk utilization">
            {metrics.length === 0 ? (
              <EmptyState title="No telemetry yet" description="Metrics appear once the Rust agent completes its first sync." />
            ) : (
              <div className="space-y-2 text-xs">
                {metrics.map((m) => (
                  <div key={String(m.id)} className="flex items-center justify-between rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-2">
                    <span className="font-mono text-slate-200">{String(m.id)}</span>
                    <span className="text-slate-400">
                      CPU: <strong className="text-slate-100">{Number(m.cpu || 0).toFixed(1)}%</strong> · RAM:{' '}
                      <strong className="text-slate-100">{Number(m.memory || 0).toFixed(1)}%</strong>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {tab === 'services' && (
        <SectionCard title="Watched Services" subtitle="Services authorized via the elevated UAC helper">
          {Array.isArray(agent?.watchedServices) && agent.watchedServices.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {(agent.watchedServices as string[]).map((svc) => (
                <span key={svc} className="rounded-md border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-300">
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
            <div className="divide-y divide-[#262B36]">
              {incidents.map((inc) => (
                <div key={String(inc.id)} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-slate-100">{String(inc.type || inc.id)} · {String(inc.target || '')}</p>
                    <p className="text-slate-400">Severity: {String(inc.severity || 'P2')}</p>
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
          <Link to="/app/diagnostics" className="text-xs font-semibold text-[#F97316] hover:underline">
            Open Centralized Diagnostics →
          </Link>
        </SectionCard>
      )}
    </div>
  );
}

function InfoBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#262B36] bg-[#161920] p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-1 text-base font-bold text-slate-100">{value}</p>
    </div>
  );
}
