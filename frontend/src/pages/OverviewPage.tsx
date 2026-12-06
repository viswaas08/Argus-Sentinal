import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Activity, AlertTriangle, ArrowRight, CheckCircle2, Globe, Plus, ShieldCheck } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

function timeAgoLabel(raw: unknown): string {
  if (!raw) return 'Never';
  const ts = typeof raw === 'string' ? Date.parse(raw) : Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function isFresh(raw: unknown, staleMs = 120_000): boolean {
  if (!raw) return false;
  const ts = typeof raw === 'string' ? Date.parse(raw) : Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  return Date.now() - ts <= staleMs;
}

function systemTone(state: string): 'healthy' | 'warning' | 'critical' | 'neutral' {
  const s = state.toLowerCase();
  if (s === 'healthy' || s === 'nominal' || s === 'online') return 'healthy';
  if (s === 'degraded' || s === 'warning') return 'warning';
  if (s === 'unhealthy' || s === 'critical' || s === 'error' || s === 'down') return 'critical';
  return 'neutral';
}

export function OverviewPage() {
  const { activeWorkspace, loading: wsLoading, registerListener } = useTenant();
  const [applications, setApplications] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [executions, setExecutions] = useState<Record<string, unknown>[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    setLoadErr(null);

    const onErr = (e: Error) => setLoadErr(e.message);

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'applications'), limit(50)),
      (s) =>
        setApplications(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() })),
            activeWorkspace
          )
        ),
      onErr
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), orderBy('createdAt', 'desc'), limit(50)),
      (s) =>
        setIncidents(
          filterByAssignedSystems(
            s.docs
              .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
              .sort(
                (a, b) =>
                  Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || ''))
              ),
            activeWorkspace
          )
        ),
      onErr
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recoveryExecutions'), orderBy('createdAt', 'desc'), limit(25)),
      (s) => setExecutions(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'audit_logs'), orderBy('createdAt', 'desc'), limit(8)),
      (s) => setEvents(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onErr
    );

    [u1, u2, u3, u4].forEach(registerListener);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [activeWorkspace, registerListener]);

  const activeIncidents = useMemo(
    () =>
      incidents.filter((inc) => {
        const st = String(inc.status || 'open').toLowerCase();
        return st !== 'resolved' && st !== 'closed' && st !== 'verified';
      }),
    [incidents]
  );

  const topIncidents = useMemo(() => activeIncidents.slice(0, 5), [activeIncidents]);

  if (wsLoading) {
    return <p className="text-sm text-[#667085]">Loading workspace overview...</p>;
  }

  if (!activeWorkspace) {
    return (
      <EmptyState
        title="No Active Workspace"
        description="Create an Individual or Team workspace from the sidebar selector to begin monitoring."
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="WORKSPACE / OPERATIONS"
        title="Infrastructure Overview"
        description={`Operational posture for ${activeWorkspace.org.name} (${activeWorkspace.org.type} · ${activeWorkspace.role}).`}
        actions={
          <div className="flex items-center gap-2">
            <Link
              to="/app/applications"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#FFFFFF] border border-[#E4E7EC] text-[#182230] hover:bg-[#F9FAFB] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-[#54799F]" />
              Connect Source
            </Link>
            <Link
              to="/app/monitoring"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#344B67] text-white hover:bg-[#2A3D54] transition-colors"
            >
              <Activity className="w-3.5 h-3.5" />
              Live Monitoring
            </Link>
          </div>
        }
      />

      {loadErr && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/5 px-3.5 py-2 text-xs text-[#C44747]">
          Unable to load workspace data: {loadErr}
        </div>
      )}

      {/* Compact 3-block summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
              Sources Connected
            </p>
            <p className="text-2xl font-semibold text-[#182230] mt-0.5 tabular-nums">
              {applications.length}
            </p>
          </div>
          <Globe className="w-5 h-5 text-[#54799F]" />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
              Active Incidents
            </p>
            <p
              className={`text-2xl font-semibold mt-0.5 tabular-nums ${
                activeIncidents.length > 0 ? 'text-[#C44747]' : 'text-[#27845A]'
              }`}
            >
              {activeIncidents.length}
            </p>
          </div>
          <AlertTriangle
            className={`w-5 h-5 ${activeIncidents.length > 0 ? 'text-[#C44747]' : 'text-[#27845A]'}`}
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
              Recovery Executions
            </p>
            <p className="text-2xl font-semibold text-[#182230] mt-0.5 tabular-nums">
              {executions.length}
            </p>
          </div>
          <ShieldCheck className="w-5 h-5 text-[#344B67]" />
        </div>
      </div>

      {/* Asymmetric 62 / 38 split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 62% (7 cols): Needs attention */}
        <div className="lg:col-span-7">
          <SectionCard
            title="Needs attention"
            subtitle={
              activeIncidents.length > 0
                ? `Showing top ${topIncidents.length} of ${activeIncidents.length} active incident(s)`
                : 'No active incidents'
            }
            action={
              <Link
                to="/app/incidents"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#344B67] hover:text-[#182230]"
              >
                View all incidents
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            }
          >
            {topIncidents.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <CheckCircle2 className="w-6 h-6 text-[#27845A] mx-auto" />
                <p className="text-sm font-medium text-[#182230]">All systems nominal</p>
                <p className="text-xs text-[#667085]">
                  No active incidents require triage right now.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#E4E7EC]">
                {topIncidents.map((inc) => {
                  const sev = String(inc.severity || 'warning').toLowerCase();
                  const tone =
                    sev === 'critical' || sev === 'high'
                      ? 'critical'
                      : sev === 'warning' || sev === 'medium'
                      ? 'warning'
                      : 'neutral';
                  const title = String(inc.title || inc.issueType || inc.appName || 'Active Incident');
                  const source = String(inc.appName || inc.sourceName || inc.applicationId || 'Unknown source');
                  const summary = String(
                    inc.summary || inc.rootCause || inc.description || 'Investigate in Command Center.'
                  );

                  return (
                    <Link
                      key={String(inc.id)}
                      to="/app/incidents"
                      className="block py-3 px-1 hover:bg-[#F5F7FA] rounded transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <StatusIndicator tone={tone} label={sev.toUpperCase()} />
                            <span className="text-xs font-medium text-[#667085] truncate">
                              {source}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-[#182230] truncate">{title}</p>
                          <p className="text-xs text-[#667085] truncate">{summary}</p>
                        </div>
                        <div className="shrink-0 text-right space-y-1">
                          <span className="inline-block px-2 py-0.5 rounded text-[11px] font-medium bg-[#F5F7FA] border border-[#E4E7EC] text-[#344B67]">
                            {String(inc.status || 'open')}
                          </span>
                          <p className="text-[11px] text-[#667085] tabular-nums">
                            {timeAgoLabel(inc.createdAt)}
                          </p>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </div>

        {/* Right 38% (5 cols): Connected sources */}
        <div className="lg:col-span-5">
          <SectionCard
            title="Connected sources"
            subtitle={`${applications.length} registered target(s)`}
            action={
              <Link
                to="/app/applications"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#344B67] hover:text-[#182230]"
              >
                Manage sources
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            }
          >
            {applications.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-sm font-medium text-[#182230]">No sources connected</p>
                <p className="text-xs text-[#667085]">
                  Connect a simulator or host agent to stream telemetry.
                </p>
                <Link
                  to="/app/applications"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#344B67] text-white hover:bg-[#2A3D54]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Connect Source
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-[#E4E7EC]">
                {applications.map((app) => {
                  const name = String(app.name || app.applicationId || app.id);
                  const connType = String(app.connectionType || 'simulator');
                  const lastSeen = app.lastHeartbeat || app.updatedAt || app.createdAt;
                  const fresh = isFresh(lastSeen);
                  const apiStatus = String(
                    app.connectionStatus || (fresh ? 'connected' : 'awaiting sync')
                  );
                  const sysState = String(app.healthStatus || app.status || 'unknown');

                  return (
                    <div key={String(app.id)} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#182230] truncate">{name}</p>
                        <p className="text-[11px] text-[#667085]">
                          {connType} · API: <span className="text-[#182230]">{apiStatus}</span> ·{' '}
                          <span className={fresh ? 'text-[#27845A]' : 'text-[#B7791F]'}>
                            {fresh ? `Fresh (${timeAgoLabel(lastSeen)})` : `Stale (${timeAgoLabel(lastSeen)})`}
                          </span>
                        </p>
                      </div>
                      <StatusIndicator tone={systemTone(sysState)} label={sysState} />
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Concise recent workspace activity */}
      {events.length > 0 && (
        <SectionCard title="Recent workspace events" subtitle="Latest operational audit entries">
          <div className="divide-y divide-[#E4E7EC]">
            {events.slice(0, 5).map((ev) => (
              <div key={String(ev.id)} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#F5F7FA] border border-[#E4E7EC] text-[#344B67]">
                    {String(ev.action || 'event')}
                  </span>
                  <span className="text-[#667085] truncate">
                    {String(ev.targetType || 'workspace')} {ev.targetId ? `· ${String(ev.targetId)}` : ''}
                  </span>
                </div>
                <span className="text-[11px] text-[#667085] shrink-0 tabular-nums">
                  {timeAgoLabel(ev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
