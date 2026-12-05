import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Activity, AlertTriangle, Bot, CheckCircle2, Cpu, Plus, Plug, Users } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';
import { LatestReleaseTile } from '../components/LatestReleaseTile';

export function OverviewPage() {
  const { activeWorkspace, loading: wsLoading, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [predictions, setPredictions] = useState<Record<string, unknown>[]>([]);
  const [plans, setPlans] = useState<Record<string, unknown>[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    setLoadErr(null);

    const onErr = (e: Error) => setLoadErr(e.message);

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'agents'), limit(50)),
      (s) => setAgents(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), limit(50)),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'predictions'), limit(50)),
      (s) => setPredictions(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recovery_plans'), limit(50)),
      (s) => setPlans(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u5 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'audit_logs'),
        orderBy('createdAt', 'desc'),
        limit(10)
      ),
      (s) => setEvents(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );

    [u1, u2, u3, u4, u5].forEach(registerListener);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [activeWorkspace, registerListener]);

  if (wsLoading) {
    return <p className="text-sm text-slate-400">Loading workspace overview...</p>;
  }

  if (!activeWorkspace) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center">
        <h1 className="text-xl font-bold">No Active Workspace</h1>
        <p className="mt-2 text-sm text-slate-400">
          Create an Individual or Team workspace from the sidebar selector to begin monitoring.
        </p>
      </div>
    );
  }

  const onlineCount = agents.filter(
    (a) =>
      deriveAgentStatus(a.status as string | undefined, a.lastHeartbeat as string | undefined) ===
      'online'
  ).length;
  const openIncidents = incidents.filter((i) => i.status !== 'resolved');
  const highRiskPredictions = predictions.filter((p) => p.riskLevel === 'high');
  const pendingApprovals = plans.filter((p) => p.status === 'pending_approval');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Infrastructure Overview</h1>
          <p className="text-sm text-slate-400">
            {activeWorkspace.org.name} •{' '}
            {activeWorkspace.org.type === 'individual' ? 'Individual Workspace' : 'Team Workspace'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/app/agents"
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" /> Register Host
          </Link>
          <Link
            to="/app/integrations"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Plug className="h-3.5 w-3.5" /> Connect Integration
          </Link>
          {activeWorkspace.org.type === 'organization' && (
            <Link
              to="/app/team"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Users className="h-3.5 w-3.5" /> Invite Member
            </Link>
          )}
        </div>
      </div>

      {loadErr && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300">
          Firestore error: {loadErr}
        </div>
      )}

      {/* Compact KPI Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <CompactStat
          icon={Cpu}
          label="Hosts Online"
          value={`${onlineCount} / ${agents.length}`}
          to="/app/monitoring"
        />
        <CompactStat
          icon={AlertTriangle}
          label="Open Incidents"
          value={openIncidents.length}
          to="/app/incidents"
        />
        <CompactStat
          icon={Bot}
          label="High-Risk Predictions"
          value={highRiskPredictions.length}
          to="/app/ai-ops"
        />
        <CompactStat
          icon={CheckCircle2}
          label="Pending Approvals"
          value={pendingApprovals.length}
          to="/app/recovery"
        />
      </div>

      <LatestReleaseTile />

      {agents.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
          <h2 className="font-semibold">Get Started with Argus Sentinel</h2>
          <p className="mt-1 text-sm text-slate-400">
            No host agents are enrolled in this workspace yet. Generate an enrollment code on the
            Agents page or install Argus Connection Center on your Windows/Linux host.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/app/agents"
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
            >
              Enroll Your First Host
            </Link>
            <Link
              to="/app/integrations"
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              Browse Supported Integrations
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Host Status Table */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Registered Hosts</h2>
              <Link to="/app/monitoring" className="text-xs text-cyan-400 hover:underline">
                View all
              </Link>
            </div>
            <div className="space-y-2 text-xs">
              {agents.slice(0, 6).map((a) => {
                const status = deriveAgentStatus(
                  a.status as string | undefined,
                  a.lastHeartbeat as string | undefined
                );
                return (
                  <div
                    key={String(a.id)}
                    className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2"
                  >
                    <div>
                      <p className="font-medium text-slate-200">
                        {String(a.hostname || a.name || a.id)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {String(a.os || 'unknown')} • v{String(a.agentVersion || '1.0.0')}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        status === 'online'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : status === 'revoked'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {status}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Incidents */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Active Incidents</h2>
              <Link to="/app/incidents" className="text-xs text-cyan-400 hover:underline">
                Command Center
              </Link>
            </div>
            {openIncidents.length === 0 ? (
              <p className="text-xs text-slate-400">No active incidents detected.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {openIncidents.slice(0, 5).map((inc) => (
                  <div
                    key={String(inc.id)}
                    className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2"
                  >
                    <span>
                      <span className="mr-2 rounded bg-rose-500/20 px-1.5 py-0.5 font-bold text-rose-300">
                        {String(inc.priorityBand || 'P3')}
                      </span>
                      {String(inc.anomalyType)} on {String(inc.target)}
                    </span>
                    <span className="text-slate-400">{String(inc.status || 'open')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recent Audit Events */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-semibold">Recent Infrastructure & Audit Events</h2>
        </div>
        <div className="space-y-2 text-xs">
          {events.map((ev) => (
            <div
              key={String(ev.id)}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2"
            >
              <span>
                <span className="font-mono text-cyan-300">{String(ev.action)}</span> —{' '}
                {String(ev.targetType)}:{String(ev.targetId)}
              </span>
              <span className="text-slate-500">{String(ev.createdAt || '')}</span>
            </div>
          ))}
          {events.length === 0 && (
            <p className="text-slate-400">No audit events recorded in this workspace yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function CompactStat({
  icon: Icon,
  label,
  value,
  to,
}: {
  icon: typeof Cpu;
  label: string;
  value: string | number;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-700"
    >
      <div className="flex items-center justify-between text-slate-400">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4 text-cyan-400" />
      </div>
      <p className="mt-1.5 text-xl font-bold">{value}</p>
    </Link>
  );
}
