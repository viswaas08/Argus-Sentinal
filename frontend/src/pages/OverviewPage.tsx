import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

export function OverviewPage() {
  const { activeWorkspace, loading: wsLoading, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [commands, setCommands] = useState<Record<string, unknown>[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    setLoadErr(null);
    const onErr = (e: Error) => setLoadErr(e.message);

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'agents'), limit(100)),
      (s) =>
        setAgents(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() })),
            activeWorkspace
          )
        ),
      onErr
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), limit(100)),
      (s) =>
        setIncidents(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() })),
            activeWorkspace
          )
        ),
      onErr
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'remote_commands'), limit(50)),
      (s) => setCommands(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'audit_logs'), orderBy('at', 'desc'), limit(10)),
      (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );

    const unsubs = [u1, u2, u3, u4];
    unsubs.forEach((u) => registerListener(u));
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeWorkspace, registerListener]);

  const stats = useMemo(() => {
    const online = agents.filter((a) => a.status === 'ready').length;
    const offline = agents.filter((a) => a.status === 'offline').length;
    const openIncidents = incidents.filter((i) => i.status !== 'resolved');
    const critical = openIncidents.filter(
      (i) => i.severity === 'critical' || i.severity === 'P1'
    ).length;
    const pendingApprovals = openIncidents.filter(
      (i) => i.status === 'open' || i.status === 'acknowledged'
    ).length;
    const executedRecoveries = commands.filter((c) => c.status === 'executed').length;
    return {
      total: agents.length,
      online,
      offline,
      critical,
      pendingApprovals,
      executedRecoveries,
      openCount: openIncidents.length,
    };
  }, [agents, incidents, commands]);

  if (wsLoading) {
    return <div className="py-12 text-center text-sm text-[#717171]">Loading fleet overview...</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Fleet Overview"
        title={activeWorkspace?.org.name || 'Infrastructure Overview'}
        description="Real-time host availability, active incidents, and human-approved recovery telemetry."
        actions={
          <Link
            to="/app/fleet"
            className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-4 py-2 text-xs font-semibold text-white hover:bg-[#EA580C]"
          >
            Manage Fleet <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      />

      {loadErr && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {loadErr}
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard label="Registered Machines" value={stats.total} icon={Server} />
        <KpiCard label="Online Hosts" value={stats.online} icon={CheckCircle2} tone="green" />
        <KpiCard label="Offline Hosts" value={stats.offline} icon={Activity} tone={stats.offline > 0 ? 'amber' : 'neutral'} />
        <KpiCard label="Critical / Open" value={`${stats.critical} / ${stats.openCount}`} icon={AlertTriangle} tone={stats.critical > 0 ? 'red' : 'neutral'} />
        <KpiCard label="Executed Recoveries" value={stats.executedRecoveries} icon={ShieldCheck} tone="green" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Registered Fleet Status"
          subtitle="Live Rust agent connection states"
          action={
            <Link to="/app/fleet" className="text-xs font-semibold text-[#F97316] hover:underline">
              View all
            </Link>
          }
        >
          {agents.length === 0 ? (
            <EmptyState
              title="No machines enrolled yet"
              description="Enroll your first Windows or Linux host in Infrastructure Fleet to start local-first monitoring."
              action={
                <Link
                  to="/app/fleet"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Enroll Machine
                </Link>
              }
            />
          ) : (
            <div className="divide-y divide-[#262B36]">
              {agents.slice(0, 6).map((a) => (
                <Link
                  key={String(a.id)}
                  to={`/app/fleet/${String(a.id)}`}
                  className="flex items-center justify-between rounded-md px-2 py-3 hover:bg-[#1E222B]"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-100">
                      {String(a.name || a.hostname || a.id)}
                    </p>
                    <p className="text-xs text-slate-400">
                      {String(a.osVersion || 'Pending OS info')} · v{String(a.agentVersion || '1.0.10')}
                    </p>
                  </div>
                  <StatusIndicator
                    tone={
                      a.status === 'ready'
                        ? 'healthy'
                        : a.status === 'offline'
                        ? 'critical'
                        : 'warning'
                    }
                    label={String(a.status || 'pending')}
                  />
                </Link>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Recent Operational Audit"
          subtitle="Server-recorded enrollment, recovery, and configuration events"
        >
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No audit events yet"
              description="Operational events appear here as agents enroll, report incidents, or execute approved commands."
            />
          ) : (
            <div className="divide-y divide-[#262B36]">
              {auditLogs.map((log) => (
                <div key={String(log.id)} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <span className="font-semibold text-slate-100">{String(log.action || '')}</span>
                    <p className="text-slate-400">Target: {String(log.targetId || '-')}</p>
                  </div>
                  <span className="rounded border border-[#262B36] bg-[#0F1115] px-2 py-0.5 text-[11px] text-slate-400">
                    {String(log.actorType || 'system')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  icon: typeof Server;
  tone?: 'green' | 'amber' | 'red' | 'neutral';
}) {
  const badgeClass =
    tone === 'green'
      ? 'bg-emerald-500/15 text-emerald-400'
      : tone === 'amber'
      ? 'bg-amber-500/15 text-amber-300'
      : tone === 'red'
      ? 'bg-rose-500/15 text-rose-400'
      : 'bg-orange-500/15 text-[#F97316]';

  return (
    <div className="rounded-xl border border-[#262B36] bg-[#161920] p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${badgeClass}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p className="mt-2 text-2xl font-bold text-slate-100 tabular-nums">{value}</p>
    </div>
  );
}
