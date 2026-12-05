import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Activity, AlertTriangle, Bot, CheckCircle2, Cpu } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';

export function OverviewPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [predictions, setPredictions] = useState<Record<string, unknown>[]>([]);
  const [recoveries, setRecoveries] = useState<Record<string, unknown>[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'agents'), limit(50)), (s) =>
      setAgents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), limit(50)),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'predictions'), limit(50)),
      (s) => setPredictions(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recovery_history'), limit(50)),
      (s) => setRecoveries(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u5 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'audit_logs'),
        orderBy('createdAt', 'desc'),
        limit(10)
      ),
      (s) => setEvents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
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

  const onlineCount = agents.filter(
    (a) =>
      deriveAgentStatus(a.status as string | undefined, a.lastHeartbeat as string | undefined) ===
      'online'
  ).length;
  const openIncidents = incidents.filter((i) => i.status !== 'resolved').length;
  const highRiskPredictions = predictions.filter((p) => p.riskLevel === 'high').length;
  const recoveredCount = recoveries.filter((r) => r.outcome === 'recovered').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Infrastructure Overview</h1>
        <p className="text-sm text-slate-400">
          Workspace: {activeWorkspace?.org.name} ({activeWorkspace?.org.type})
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          icon={Cpu}
          label="Registered Hosts (Online)"
          value={`${agents.length} (${onlineCount} online)`}
        />
        <MetricCard
          icon={AlertTriangle}
          label="Open Incidents"
          value={openIncidents}
        />
        <MetricCard
          icon={Bot}
          label="Predictions (High Risk)"
          value={`${predictions.length} (${highRiskPredictions} high)`}
        />
        <MetricCard
          icon={CheckCircle2}
          label="Verified Recoveries"
          value={`${recoveredCount} / ${recoveries.length}`}
        />
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan-400" />
          <h2 className="font-semibold">Recent Audit Events</h2>
        </div>
        <div className="space-y-2 text-sm">
          {events.map((ev) => (
            <div
              key={String(ev.id)}
              className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2"
            >
              <span>
                <span className="font-mono text-xs text-cyan-300">{String(ev.action)}</span> —{' '}
                {String(ev.targetType)}:{String(ev.targetId)}
              </span>
              <span className="text-xs text-slate-400">{String(ev.createdAt || '')}</span>
            </div>
          ))}
          {events.length === 0 && (
            <p className="text-xs text-slate-400">No audit events recorded yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Cpu;
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-center justify-between text-slate-400">
        <span className="text-xs">{label}</span>
        <Icon className="h-4 w-4 text-cyan-400" />
      </div>
      <p className="mt-2 text-2xl font-bold">{value}</p>
    </div>
  );
}
