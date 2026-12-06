import { useEffect, useState } from 'react';
import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Link } from 'react-router-dom';
import {
  ShieldAlert,
  Users,
  Building2,
  Cpu,
  Bot,
  AlertTriangle,
  Activity,
  Gauge,
  Package,
  FileSearch,
  Settings,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';
import { getAiUsageLogs, getAiWorkerUrl, clearAiUsageLogs } from '../services/ai/workerAiClient';

type AdminTab =
  | 'overview'
  | 'users'
  | 'organizations'
  | 'agents'
  | 'workers'
  | 'incidents'
  | 'health'
  | 'usage'
  | 'releases'
  | 'audit'
  | 'settings';

const tabs: { id: AdminTab; label: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'organizations', label: 'Organizations', icon: Building2 },
  { id: 'agents', label: 'Host Agents', icon: Cpu },
  { id: 'workers', label: 'AI Workers', icon: Bot },
  { id: 'incidents', label: 'Incidents', icon: AlertTriangle },
  { id: 'health', label: 'Platform Health', icon: Activity },
  { id: 'usage', label: 'Usage & Quotas', icon: Gauge },
  { id: 'releases', label: 'Releases', icon: Package },
  { id: 'audit', label: 'Security Audit', icon: FileSearch },
  { id: 'settings', label: 'Platform Settings', icon: Settings },
];

export function DeveloperAdminPage() {
  const { user, isPlatformAdmin, loading } = useAuth();
  const hasAdminAccess = isPlatformAdmin;
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [searchTerm, setSearchTerm] = useState('');
  const [users, setUsers] = useState<Record<string, unknown>[]>([]);
  const [orgs, setOrgs] = useState<Record<string, unknown>[]>([]);
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [predictions, setPredictions] = useState<Record<string, unknown>[]>([]);
  const [releases, setReleases] = useState<Record<string, unknown>[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({
    enrollmentExpiryMinutes: 10,
    defaultMetricIntervalSeconds: 15,
    maintenanceMode: false,
    maxAgentsPerOrg: 25,
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!hasAdminAccess || !isFirebaseConfigured || !db || !user) return;

    const loadPlatformData = async () => {
      try {
        const results = await Promise.allSettled([
          getDocs(query(collection(db!, 'users'), limit(100))),
          getDocs(query(collection(db!, 'organizations'), limit(100))),
          getDocs(query(collectionGroup(db!, 'agents'), limit(200))),
          getDocs(query(collectionGroup(db!, 'incidents'), limit(100))),
          getDocs(query(collectionGroup(db!, 'predictions'), limit(100))),
          getDocs(query(collection(db!, 'platform_releases'), limit(20))),
          getDocs(query(collectionGroup(db!, 'audit_logs'), orderBy('createdAt', 'desc'), limit(100))),
          getDocs(query(collection(db!, 'platform_settings'), limit(10))),
        ]);

        const [uRes, oRes, aRes, iRes, pRes, rRes, audRes, setRes] = results;
        if (uRes.status === 'fulfilled') setUsers(uRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (oRes.status === 'fulfilled') setOrgs(oRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (aRes.status === 'fulfilled') setAgents(aRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (iRes.status === 'fulfilled') setIncidents(iRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (pRes.status === 'fulfilled') setPredictions(pRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (rRes.status === 'fulfilled') setReleases(rRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (audRes.status === 'fulfilled') setAuditLogs(audRes.value.docs.map((d) => ({ id: d.id, ...d.data() })));
        if (setRes.status === 'fulfilled' && setRes.value.docs.length > 0) {
          setSettings((prev) => ({ ...prev, ...setRes.value.docs[0].data() }));
        }
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) {
          setStatusMessage(`Loaded platform data (${failed} optional collectionGroup query unavailable).`);
        }
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : 'Failed to load platform data.');
      }
    };

    loadPlatformData();
  }, [hasAdminAccess, user]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] text-[#667085]">
        Verifying platform credentials...
      </div>
    );
  }

  if (!hasAdminAccess || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F7FA] px-4 text-[#182230]">
        <ShieldAlert className="h-12 w-12 text-[#C44747]" />
        <h1 className="mt-4 text-2xl font-bold">Access Denied</h1>
        <p className="mt-2 max-w-md text-center text-sm text-[#667085]">
          The Developer Admin Console requires an explicitly provisioned platform administrator
          account.
        </p>
        <Link
          to="/app"
          className="mt-6 inline-flex items-center gap-2 rounded-md border border-[#E4E7EC] bg-white px-4 py-2 text-sm text-[#344B67] hover:bg-[#F9FAFB]"
        >
          <ArrowLeft className="h-4 w-4" /> Return to Workspace
        </Link>
      </div>
    );
  }

  const derivedAgents = agents.map((a) => ({
    ...a,
    derivedStatus: deriveAgentStatus(
      a.status as string | undefined,
      a.lastHeartbeat as string | undefined
    ),
  })) as (Record<string, unknown> & { derivedStatus: ReturnType<typeof deriveAgentStatus> })[];

  const onlineAgents = derivedAgents.filter((a) => a.derivedStatus === 'online').length;
  const offlineAgents = derivedAgents.filter((a) => a.derivedStatus === 'offline').length;
  const degradedAgents = derivedAgents.filter((a) => a.derivedStatus === 'degraded').length;
  const revokedAgents = derivedAgents.filter((a) => a.derivedStatus === 'revoked').length;
  const individualOrgs = orgs.filter((o) => o.type === 'individual').length;
  const teamOrgs = orgs.filter((o) => o.type === 'organization').length;
  const openIncidents = incidents.filter((i) => i.status !== 'resolved').length;
  const criticalIncidents = incidents.filter(
    (i) => i.status !== 'resolved' && i.priorityBand === 'P1'
  ).length;

  const toggleUserStatus = async (targetUid: string, currentStatus: string) => {
    if (!db) return;
    const nextStatus = currentStatus === 'suspended' ? 'active' : 'suspended';
    await updateDoc(doc(db, 'users', targetUid), { status: nextStatus });
    setUsers((prev) => prev.map((u) => (u.id === targetUid ? { ...u, status: nextStatus } : u)));
    setStatusMessage(`User ${targetUid} updated to ${nextStatus}.`);
  };

  const toggleOrgStatus = async (orgId: string, currentStatus: string) => {
    if (!db) return;
    const nextStatus = currentStatus === 'suspended' ? 'active' : 'suspended';
    await updateDoc(doc(db, 'organizations', orgId), { status: nextStatus });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user?.uid || 'local-admin',
      actorRole: 'platform_admin',
      action: `organization.${nextStatus}`,
      targetType: 'organization',
      targetId: orgId,
      details: { previousStatus: currentStatus, nextStatus },
      createdAt: new Date().toISOString(),
    });
    setOrgs((prev) => prev.map((o) => (o.id === orgId ? { ...o, status: nextStatus } : o)));
    setStatusMessage(`Organization ${orgId} updated to ${nextStatus} (audited).`);
  };

  const revokeAgent = async (orgId: string, agentId: string) => {
    if (!db) return;
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'organizations', orgId, 'agents', agentId), {
      status: 'revoked',
      revokedAt: now,
      revokedByUid: user?.uid || 'local-admin',
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user?.uid || 'local-admin',
      actorRole: 'platform_admin',
      action: 'agent.revoked',
      targetType: 'agent',
      targetId: agentId,
      details: { reason: 'Platform admin revocation' },
      createdAt: now,
    });
    setAgents((prev) => prev.map((a) => (a.id === agentId ? { ...a, status: 'revoked' } : a)));
    setStatusMessage(`Agent ${agentId} revoked.`);
  };

  const saveSettings = async () => {
    if (!db) return;
    await setDoc(doc(db, 'platform_settings', 'global'), {
      ...settings,
      updatedByUid: user?.uid || 'local-admin',
      updatedAt: new Date().toISOString(),
    });
    setStatusMessage('Platform settings saved.');
  };

  const filteredUsers = users.filter((u) =>
    `${u.email || ''} ${u.displayName || ''}`.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredOrgs = orgs.filter((o) =>
    `${o.name || ''} ${o.id || ''}`.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#182230]">
      <aside className="w-64 border-r border-[#E4E7EC] bg-white p-4">
        <div className="mb-6 flex items-center justify-between">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#344B67]">
            Admin Console
          </span>
          <Link to="/app" className="text-xs text-[#667085] hover:text-[#182230]">
            Exit
          </Link>
        </div>
        <nav className="space-y-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium ${
                  activeTab === t.id
                    ? 'bg-[#344B67] text-white'
                    : 'text-[#667085] hover:bg-[#F5F7FA] hover:text-[#182230]'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="flex-1 p-8">
        {statusMessage && (
          <div className="mb-4 rounded-md border border-[#54799F]/30 bg-[#54799F]/10 px-4 py-2 text-sm text-[#182230]">
            {statusMessage}
          </div>
        )}

        {activeTab === 'overview' && (
          <div>
            <h1 className="text-2xl font-bold">Platform Overview</h1>
            <div className="mt-6 grid gap-4 sm:grid-cols-4">
              <StatCard label="Registered Users" value={users.length} />
              <StatCard
                label="Workspaces (Indiv / Org)"
                value={`${individualOrgs} / ${teamOrgs}`}
              />
              <StatCard
                label="Host Agents (Online / Offline / Degraded / Revoked)"
                value={`${onlineAgents} / ${offlineAgents} / ${degradedAgents} / ${revokedAgents}`}
              />
              <StatCard
                label="Incidents (Open / P1 Critical)"
                value={`${openIncidents} / ${criticalIncidents}`}
              />
              <StatCard label="Predictions Generated" value={predictions.length} />
              <StatCard label="Releases Published" value={releases.length} />
              <StatCard label="Audit Events Loaded" value={auditLogs.length} />
              <StatCard label="Maintenance Mode" value={settings.maintenanceMode ? 'ON' : 'OFF'} />
            </div>
          </div>
        )}

        {activeTab === 'users' && (
          <div>
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold">Users</h1>
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search users..."
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-900 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredUsers.map((u) => (
                    <tr key={String(u.id)}>
                      <td className="px-4 py-3">{String(u.email || '')}</td>
                      <td className="px-4 py-3">{String(u.displayName || '')}</td>
                      <td className="px-4 py-3">{String(u.plan || '')}</td>
                      <td className="px-4 py-3">{String(u.status || 'active')}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() =>
                            toggleUserStatus(String(u.id), String(u.status || 'active'))
                          }
                          className="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                        >
                          {u.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'organizations' && (
          <div>
            <h1 className="text-2xl font-bold">Organizations</h1>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-900 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Owner UID</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredOrgs.map((o) => (
                    <tr key={String(o.id)}>
                      <td className="px-4 py-3">{String(o.name || '')}</td>
                      <td className="px-4 py-3">{String(o.type || '')}</td>
                      <td className="px-4 py-3 font-mono text-xs">{String(o.ownerUid || '')}</td>
                      <td className="px-4 py-3">{String(o.status || 'active')}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() =>
                            toggleOrgStatus(String(o.id), String(o.status || 'active'))
                          }
                          className="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                        >
                          {o.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'agents' && (
          <div>
            <h1 className="text-2xl font-bold">Global Host Agents</h1>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-900 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Agent ID</th>
                    <th className="px-4 py-3">Hostname</th>
                    <th className="px-4 py-3">OS</th>
                    <th className="px-4 py-3">Derived Status</th>
                    <th className="px-4 py-3">Last Heartbeat</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {derivedAgents.map((a) => (
                    <tr key={String(a.id)}>
                      <td className="px-4 py-3 font-mono text-xs">{String(a.id)}</td>
                      <td className="px-4 py-3">{String((a as Record<string, unknown>).hostname || '—')}</td>
                      <td className="px-4 py-3">{String((a as Record<string, unknown>).os || '—')}</td>
                      <td className="px-4 py-3">{a.derivedStatus}</td>
                      <td className="px-4 py-3 text-xs">
                        {String((a as Record<string, unknown>).lastHeartbeat || 'Never')}
                      </td>
                      <td className="px-4 py-3">
                        {a.derivedStatus !== 'revoked' && (
                          <button
                            onClick={() =>
                              revokeAgent(
                                String((a as Record<string, unknown>).orgId || ''),
                                String(a.id)
                              )
                            }
                            className="rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'workers' && (
          <div>
            <h1 className="text-2xl font-bold">AI Worker Operations</h1>
            <p className="mt-2 text-sm text-slate-400">
              Worker statuses reflect live heartbeats emitted by the Python Argus Runtime
              Orchestrator (not static configuration records).
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {['Prediction', 'Detection', 'Recovery', 'Verification'].map((worker) => (
                <div
                  key={worker}
                  className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold">{worker} Worker</h2>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                      Awaiting runtime heartbeat
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-400">
                    Connect `argus_runtime` to emit live worker heartbeats and task metrics.
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'usage' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-bold">AI Usage &amp; Quotas</h1>
                <p className="text-sm text-slate-400">
                  AdaptationLabs AI proxy: {getAiWorkerUrl() || 'Not configured (Settings)'}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => clearAiUsageLogs()}
                  className="rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs text-[#667085] hover:text-[#C44747]"
                >
                  Clear AI Logs
                </button>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs">
              {getAiUsageLogs().length === 0 ? (
                <p className="text-slate-400">No AdaptationLabs AI calls logged in this session yet.</p>
              ) : (
                getAiUsageLogs().map((log) => (
                  <div key={log.id} className="flex justify-between rounded border border-slate-800 bg-slate-950 px-3 py-2">
                    <span className="text-slate-200">
                      <strong className="text-cyan-300">{log.action}</strong> ({log.applicationId}) — {log.summary}
                    </span>
                    <span className="text-slate-400">
                      {log.model} · {log.latencyMs} ms · {log.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'health' && (
          <div className="space-y-4">
            <h1 className="font-display text-2xl font-bold text-[#182230]">
              System Health &amp; Simulator Consoles
            </h1>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <a href="/sim/kernelwatch" target="_blank" rel="noreferrer" className="rounded-lg border border-[#E4E7EC] bg-white p-4 hover:border-[#344B67]">
                <p className="font-semibold text-[#182230]">KernelWatch (Linux) ↗</p>
                <p className="mt-1 font-mono text-[#667085]">Key: argus-sim-kernelwatch-linux</p>
              </a>
              <a href="/sim/windows-health" target="_blank" rel="noreferrer" className="rounded-lg border border-[#E4E7EC] bg-white p-4 hover:border-[#344B67]">
                <p className="font-semibold text-[#182230]">Windows Health ↗</p>
                <p className="mt-1 font-mono text-[#667085]">Key: argus-sim-windows-health-simulator</p>
              </a>
              <a href="/sim/infrapulse" target="_blank" rel="noreferrer" className="rounded-lg border border-[#E4E7EC] bg-white p-4 hover:border-[#344B67]">
                <p className="font-semibold text-[#182230]">InfraPulse Fleet ↗</p>
                <p className="mt-1 font-mono text-[#667085]">Key: argus-sim-infrapulse-simulator</p>
              </a>
              <a href="/sim/agent" target="_blank" rel="noreferrer" className="rounded-lg border border-[#E4E7EC] bg-white p-4 hover:border-[#344B67]">
                <p className="font-semibold text-[#182230]">Agent Service ↗</p>
                <p className="mt-1 font-mono text-[#667085]">1-code-per-device pairing</p>
              </a>
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="max-w-xl">
            <h1 className="text-2xl font-bold">Platform Settings</h1>
            <div className="mt-6 space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
              <div>
                <label className="block text-xs text-slate-400">
                  Enrollment Expiry (minutes)
                </label>
                <input
                  type="number"
                  value={Number(settings.enrollmentExpiryMinutes)}
                  onChange={(e) =>
                    setSettings({ ...settings, enrollmentExpiryMinutes: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400">
                  Default Metric Interval (seconds)
                </label>
                <input
                  type="number"
                  value={Number(settings.defaultMetricIntervalSeconds)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      defaultMetricIntervalSeconds: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(settings.maintenanceMode)}
                  onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })}
                />
                Maintenance Mode
              </label>
              <button
                onClick={saveSettings}
                className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
              >
                Save Platform Settings
              </button>
            </div>
          </div>
        )}

        {['incidents', 'health', 'usage', 'releases', 'audit'].includes(activeTab) && (
          <div>
            <h1 className="text-2xl font-bold capitalize">{activeTab}</h1>
            <p className="mt-2 text-sm text-slate-400">
              Loaded {activeTab === 'incidents' ? incidents.length : activeTab === 'releases' ? releases.length : auditLogs.length} live Firestore records.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-bold">{value}</p>
    </div>
  );
}
