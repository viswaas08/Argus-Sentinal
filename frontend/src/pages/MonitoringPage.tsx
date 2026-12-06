import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDoc, collection, limit, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { Activity, AlertTriangle, ArrowRight, Play, Server, Square } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { deriveAgentStatus } from '../lib/agentStatus';
import {
  browserMonitoringScheduler,
  type MonitoredAppTarget,
  type SchedulerStatus,
} from '../services/monitoring/scheduler';
import {
  subscribeSimulatorFirestore,
  type AnalyzedSimulatorSnapshot,
  type ExternalFirebaseConfig,
} from '../services/simulators/firestoreBridge';
import { recordOrUpdateSimulatorIncident } from '../services/intelligence/incidentRecorder';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

function sourceTone(state: string, isStale: boolean) {
  if (isStale) return 'warning' as const;
  if (state === 'healthy') return 'healthy' as const;
  if (state === 'degraded') return 'warning' as const;
  if (state === 'unhealthy' || state === 'connection_error') return 'critical' as const;
  return 'neutral' as const;
}

function formatTime(ms: number | string | undefined | null): string {
  if (!ms) return 'Never';
  const ts = typeof ms === 'string' ? Date.parse(ms) : Number(ms);
  if (!Number.isFinite(ts) || ts <= 0) return 'Never';
  return new Date(ts).toLocaleTimeString();
}

export function MonitoringPage() {
  const { user } = useAuth();
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [metrics, setMetrics] = useState<Record<string, unknown>[]>([]);
  const [browserTargets, setBrowserTargets] = useState<MonitoredAppTarget[]>([]);
  const [firestoreSnapshots, setFirestoreSnapshots] = useState<Record<string, AnalyzedSimulatorSnapshot>>({});
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [telemetryLogs, setTelemetryLogs] = useState<Array<Record<string, unknown>>>([]);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus>(() =>
    browserMonitoringScheduler.getStatus()
  );

  useEffect(() => {
    return browserMonitoringScheduler.subscribe(setSchedulerStatus);
  }, []);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'agents'), limit(50)), (s) => {
      setAgents(s.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'metrics'), orderBy('timestamp', 'desc'), limit(50)),
      (s) => setMetrics(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    let simUnsubs: Array<() => void> = [];
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'applications'), limit(25)),
      (s) => {
        const docs = filterByAssignedSystems(
          s.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>),
          activeWorkspace
        );
        const mapped: MonitoredAppTarget[] = docs
          .filter(
            (c) =>
              c.connectionType !== 'firestore_db' &&
              typeof c.baseUrl === 'string' &&
              String(c.baseUrl).startsWith('https://')
          )
          .map((c) => ({
            applicationId: String(c.applicationId || c.id),
            displayName: String(c.displayName || c.id),
            baseUrl: String(c.baseUrl),
            healthPath: String(c.healthPath || '/api/monitoring/health'),
            metricsPath: String(c.metricsPath || '/api/monitoring/metrics'),
            enabled: c.enabled !== false && c.status !== 'disabled' && c.status !== 'revoked',
          }));
        setBrowserTargets(mapped);

        simUnsubs.forEach((fn) => fn());
        simUnsubs = docs
          .filter((c) => c.connectionType === 'firestore_db' && c.enabled !== false)
          .flatMap((c) => {
            const appId = String(c.applicationId || c.id);
            const displayName = String(c.displayName || appId);
            const externalConfig = (c.externalFirebaseConfig as ExternalFirebaseConfig | null) || null;
            return [
              subscribeSimulatorFirestore({
                orgId,
                applicationId: appId,
                displayName,
                externalConfig,
                onSnapshotData: (analyzed) => {
                  setFirestoreSnapshots((prev) => ({ ...prev, [appId]: analyzed }));
                  setSelectedSourceId((prev) => prev || appId);
                  void recordOrUpdateSimulatorIncident({
                    orgId,
                    applicationId: appId,
                    displayName,
                    analyzed,
                  });
                },
              }),
            ];
          });
      }
    );

    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'telemetry'), orderBy('createdAt', 'desc'), limit(60)),
      (s) => setTelemetryLogs(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    registerListener(u1);
    registerListener(u2);
    registerListener(u3);
    registerListener(u4);
    return () => {
      u1();
      u2();
      u3();
      u4();
      simUnsubs.forEach((fn) => fn());
    };
  }, [activeWorkspace, registerListener]);

  const activeHostAgents = useMemo(
    () =>
      agents.filter((a) => {
        const st = deriveAgentStatus(a.status as string | undefined, a.lastHeartbeat as string | undefined);
        return st !== 'revoked' && Boolean(a.lastHeartbeat);
      }),
    [agents]
  );

  const simList = useMemo(() => Object.values(firestoreSnapshots), [firestoreSnapshots]);
  const selectedSim =
    simList.find((s) => s.applicationId === selectedSourceId) || simList[0] || null;
  const nowMs = Date.now();

  const summaryStats = useMemo(() => {
    let staleCount = 0;
    let degradedCount = 0;
    let latestSync = 0;
    for (const sim of simList) {
      if (nowMs - sim.receivedAt > 45_000) staleCount += 1;
      const st = String(sim.telemetry.status || 'unknown').toLowerCase();
      if (st === 'degraded' || st === 'unhealthy' || st === 'connection_error') {
        degradedCount += 1;
      }
      if (sim.receivedAt > latestSync) latestSync = sim.receivedAt;
    }
    return {
      reporting: simList.length,
      stale: staleCount,
      degraded: degradedCount,
      lastSync: latestSync > 0 ? formatTime(latestSync) : 'Never',
    };
  }, [simList, nowMs]);

  // Only log actual source incidents, degraded/unhealthy states, or active fault scenarios (max 10 rows)
  const operationalEvents = useMemo(() => {
    const out: Array<Record<string, unknown>> = [];
    const lastSigByApp: Record<string, string> = {};
    for (const log of telemetryLogs) {
      const appId = String(log.applicationId || 'unknown');
      const st = String(log.state || 'healthy').toLowerCase();
      const scen = String(log.activeScenario || 'none').toLowerCase();
      const isIncidentOrFault = st !== 'healthy' || (scen !== 'none' && scen !== '');
      if (!isIncidentOrFault) continue;

      const sig = `${st}:${scen}`;
      if (lastSigByApp[appId] === sig) continue;
      out.push(log);
      lastSigByApp[appId] = sig;
      if (out.length >= 10) break;
    }
    return out;
  }, [telemetryLogs]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="OBSERVABILITY / LIVE TELEMETRY"
        title="Live Monitoring"
        description="Real-time source health, telemetry freshness, and operational state transitions."
        actions={
          <div className="flex items-center gap-2">
            <StatusIndicator
              tone={
                schedulerStatus.sessionState === 'running' || simList.length > 0
                  ? 'healthy'
                  : 'neutral'
              }
              label={
                schedulerStatus.sessionState === 'running'
                  ? 'Polling: running'
                  : simList.length > 0
                  ? `Live sync: ${simList.length} active`
                  : 'Monitoring: idle'
              }
            />
            <Link
              to="/app/incidents"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#344B67] text-white hover:bg-[#2A3D54] transition-colors"
            >
              Incidents &amp; Recovery
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        }
      />

      {/* Compact 4-block monitoring summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
            Sources Reporting
          </p>
          <p className="text-2xl font-semibold text-[#182230] mt-0.5 tabular-nums">
            {summaryStats.reporting}
          </p>
        </div>
        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
            Sources Stale
          </p>
          <p
            className={`text-2xl font-semibold mt-0.5 tabular-nums ${
              summaryStats.stale > 0 ? 'text-[#B7791F]' : 'text-[#27845A]'
            }`}
          >
            {summaryStats.stale}
          </p>
        </div>
        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
            Degraded / Unhealthy
          </p>
          <p
            className={`text-2xl font-semibold mt-0.5 tabular-nums ${
              summaryStats.degraded > 0 ? 'text-[#C44747]' : 'text-[#27845A]'
            }`}
          >
            {summaryStats.degraded}
          </p>
        </div>
        <div className="bg-[#FFFFFF] border border-[#E4E7EC] rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
            Last Sync
          </p>
          <p className="text-lg font-semibold text-[#182230] mt-1 tabular-nums">
            {summaryStats.lastSync}
          </p>
        </div>
      </div>

      {/* HTTPS Endpoint Polling Session (only if HTTPS browser-direct targets exist) */}
      {browserTargets.length > 0 && (
        <SectionCard
          title="HTTPS Endpoint Polling"
          subtitle={`Leader tab: ${schedulerStatus.isLeaderTab ? 'Yes' : 'Observer'} · Visibility: ${schedulerStatus.visibilityState}`}
          action={
            schedulerStatus.sessionState === 'stopped' ? (
              <button
                type="button"
                onClick={() => {
                  if (!activeWorkspace || !db) return;
                  const orgId = activeWorkspace.org.id;
                  const firestore = db;
                  browserMonitoringScheduler.start(orgId, browserTargets, (snap) => {
                    void addDoc(collection(firestore, 'organizations', orgId, 'telemetry'), {
                      orgId,
                      applicationId: snap.applicationId,
                      state: snap.state,
                      latencyMs: snap.latencyMs,
                      metrics: snap.metrics,
                      provenance: 'browser_session',
                      recordedByUid: user?.uid || null,
                      createdAt: serverTimestamp(),
                    });
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a3d54]"
              >
                <Play className="h-3.5 w-3.5" /> Start Polling
              </button>
            ) : (
              <button
                type="button"
                onClick={() => browserMonitoringScheduler.stop()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#C44747]/40 bg-[#C44747]/10 px-3 py-1.5 text-xs font-medium text-[#C44747]"
              >
                <Square className="h-3.5 w-3.5" /> Stop Polling
              </button>
            )
          }
        >
          <div className="grid gap-3 md:grid-cols-3">
            {browserTargets.map((t) => {
              const snap = schedulerStatus.targets[t.applicationId];
              return (
                <div
                  key={t.applicationId}
                  className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#182230]">{t.displayName}</span>
                    <StatusIndicator
                      tone={sourceTone(snap?.state || 'unknown', false)}
                      label={snap?.state || 'unknown'}
                    />
                  </div>
                  <p className="truncate font-mono text-[11px] text-[#667085]">{t.baseUrl}</p>
                  <p className="font-mono text-[11px] text-[#667085]">
                    Last sync: {snap?.lastSuccessAt ? formatTime(snap.lastSuccessAt) : 'Never'}
                  </p>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {/* Source Status Table + Selected Source Detail */}
      {simList.length === 0 ? (
        <EmptyState
          title="No connected simulator sources"
          description="Connect an application in the Applications page using its API Key or Agent Service registration key to stream live telemetry here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Source Status Table (7 cols) */}
          <div className="lg:col-span-7">
            <SectionCard
              title="Source Status Table"
              subtitle="Click any source row to inspect live metrics and forecast"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] text-[11px] uppercase tracking-wider text-[#667085]">
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 px-2 font-medium">Freshness</th>
                      <th className="py-2 px-2 font-medium">System</th>
                      <th className="py-2 px-2 font-medium text-right">CPU</th>
                      <th className="py-2 px-2 font-medium text-right">Mem</th>
                      <th className="py-2 pl-2 font-medium text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {simList.map((fsSnap) => {
                      const st = String(fsSnap.telemetry.status || 'unknown').toLowerCase();
                      const isStale = nowMs - fsSnap.receivedAt > 45_000;
                      const selected = selectedSim?.applicationId === fsSnap.applicationId;
                      return (
                        <tr
                          key={fsSnap.applicationId}
                          onClick={() => setSelectedSourceId(fsSnap.applicationId)}
                          className={`cursor-pointer transition-colors ${
                            selected ? 'bg-[#F5F7FA]' : 'hover:bg-[#F9FAFB]'
                          }`}
                        >
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-[#182230]">{fsSnap.applicationId}</p>
                            <p className="text-[11px] font-mono text-[#667085]">
                              {String(fsSnap.telemetry.activeScenario || 'nominal')}
                            </p>
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-medium ${
                                isStale ? 'text-[#B7791F]' : 'text-[#27845A]'
                              }`}
                            >
                              {isStale ? 'Stale' : 'Live'}
                            </span>
                            <p className="text-[10px] font-mono text-[#667085] tabular-nums">
                              {formatTime(fsSnap.receivedAt)}
                            </p>
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <StatusIndicator tone={sourceTone(st, isStale)} label={st} />
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#182230]">
                            {fsSnap.telemetry.cpuUsagePercent ?? '—'}%
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#182230]">
                            {fsSnap.telemetry.memoryUsagePercent ?? '—'}%
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-[#182230]">
                            {fsSnap.telemetry.averageLatencyMs ?? '—'} ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          </div>

          {/* Selected Source Detail (5 cols) */}
          {selectedSim && (
            <div className="lg:col-span-5">
              {(() => {
                const st = String(selectedSim.telemetry.status || 'unknown').toLowerCase();
                const isStale = nowMs - selectedSim.receivedAt > 45_000;
                const pred = selectedSim.prediction as
                  | {
                      available?: boolean;
                      predictedValue?: number | null;
                      metric?: string;
                      unit?: string;
                      horizonMinutes?: number;
                    }
                  | undefined;
                const hasValidForecast =
                  Boolean(pred?.available) &&
                  pred?.predictedValue !== null &&
                  pred?.predictedValue !== undefined &&
                  Number.isFinite(Number(pred.predictedValue));
                const sourceEvents = operationalEvents
                  .filter((l) => String(l.applicationId) === selectedSim.applicationId)
                  .slice(0, 4);

                return (
                  <SectionCard
                    title={selectedSim.applicationId}
                    subtitle={`Last sync: ${formatTime(selectedSim.receivedAt)} · Scenario: ${String(
                      selectedSim.telemetry.activeScenario || 'none'
                    )}`}
                    action={
                      <StatusIndicator
                        tone={sourceTone(st, isStale)}
                        label={isStale ? `Stale (${st})` : st}
                      />
                    }
                  >
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                          <span className="text-[#667085]">CPU Utilization</span>
                          <p className="mt-1 text-lg font-semibold tabular-nums text-[#182230]">
                            {selectedSim.telemetry.cpuUsagePercent ?? '—'}%
                          </p>
                        </div>
                        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                          <span className="text-[#667085]">Memory Utilization</span>
                          <p className="mt-1 text-lg font-semibold tabular-nums text-[#182230]">
                            {selectedSim.telemetry.memoryUsagePercent ?? '—'}%
                          </p>
                        </div>
                        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                          <span className="text-[#667085]">Avg Latency</span>
                          <p className="mt-1 text-lg font-semibold tabular-nums text-[#182230]">
                            {selectedSim.telemetry.averageLatencyMs ?? '—'} ms
                          </p>
                        </div>
                        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                          <span className="text-[#667085]">Short-Horizon Forecast</span>
                          {hasValidForecast ? (
                            <>
                              <p className="mt-1 text-lg font-semibold tabular-nums text-[#182230]">
                                {Math.max(0, Math.round(Number(pred?.predictedValue)))}{' '}
                                {pred?.unit || '%'}
                              </p>
                              <p className="text-[10px] text-[#667085]">
                                {pred?.metric || 'CPU'} · next {pred?.horizonMinutes || 5}m
                              </p>
                            </>
                          ) : (
                            <p className="mt-1 text-xs font-medium text-[#667085]">
                              Forecast unavailable
                            </p>
                          )}
                        </div>
                      </div>

                      {selectedSim.issueAnalysis && (
                        <div className="rounded-md border border-[#B7791F]/30 bg-[#B7791F]/5 p-3 text-xs space-y-2">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-[#B7791F] shrink-0 mt-0.5" />
                            <p className="font-medium text-[#182230]">
                              [{selectedSim.issueAnalysis.severityLabel}]{' '}
                              {selectedSim.issueAnalysis.problemSummary}
                            </p>
                          </div>
                          <Link
                            to="/app/incidents"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#344B67] hover:underline"
                          >
                            Triage &amp; recover in Command Center
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      )}

                      {sourceEvents.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-[#667085]">
                            Recent transitions
                          </p>
                          {sourceEvents.map((ev) => {
                            const m = (ev.metrics as Record<string, unknown>) || {};
                            return (
                              <div
                                key={String(ev.id)}
                                className="flex items-center justify-between rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-[11px]"
                              >
                                <span className="text-[#182230]">
                                  {String(ev.state || 'healthy').toUpperCase()} · CPU{' '}
                                  {String(m.cpuUsagePercent ?? '—')}% · Lat{' '}
                                  {String(ev.latencyMs ?? '—')} ms
                                </span>
                                <span className="text-[#667085]">
                                  {ev.recordedAtIso ? formatTime(String(ev.recordedAtIso)) : 'Live'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </SectionCard>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Optional Active Physical Host Agents */}
      {activeHostAgents.length > 0 && (
        <SectionCard
          title={`Enrolled Host Agents (${activeHostAgents.length})`}
          subtitle="Active physical or VM agents reporting heartbeats"
        >
          <div className="grid gap-3 md:grid-cols-3 text-xs">
            {activeHostAgents.map((a) => {
              const latest = metrics.find((m) => m.agentId === a.id) as Record<string, unknown> | undefined;
              return (
                <div
                  key={String(a.id)}
                  className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3 space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[#182230]">
                    <Server className="w-3.5 h-3.5 text-[#54799F]" />
                    <span>{String(a.hostname || a.name || a.id)}</span>
                  </div>
                  <p className="font-mono text-[11px] text-[#667085]">
                    Last heartbeat: {String(a.lastHeartbeat || 'Never')}
                  </p>
                  {latest && (
                    <p className="font-mono text-[11px] text-[#182230]">
                      CPU: {String((latest.cpu as Record<string, unknown>)?.totalPercent ?? '—')}%
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {/* Recent Source Incidents (logs only when an incident or fault scenario occurs) */}
      <SectionCard
        title="Recent source incidents"
        subtitle="Logs only when a source reports a degraded/unhealthy state or active fault scenario"
        action={
          <span className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-[11px] text-[#344B67]">
            <Activity className="w-3 h-3 text-[#54799F]" />
            {operationalEvents.length} incidents
          </span>
        }
      >
        {operationalEvents.length === 0 ? (
          <p className="text-xs text-[#667085]">
            No source incidents or threshold breaches recorded.
          </p>
        ) : (
          <div className="divide-y divide-[#E4E7EC]">
            {operationalEvents.map((log) => {
              const metricsObj = (log.metrics as Record<string, unknown>) || {};
              const st = String(log.state || 'unknown').toLowerCase();
              return (
                <div
                  key={String(log.id)}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusIndicator tone={sourceTone(st, false)} label={st} />
                    <span className="font-semibold text-[#182230]">
                      {String(log.displayName || log.applicationId || 'Simulator')}
                    </span>
                    <span className="font-mono text-[11px] text-[#667085] tabular-nums">
                      CPU {String(metricsObj.cpuUsagePercent ?? '—')}% · Mem{' '}
                      {String(metricsObj.memoryUsagePercent ?? '—')}% · Lat{' '}
                      {String(log.latencyMs ?? '—')} ms
                    </span>
                    {Boolean(log.activeScenario && log.activeScenario !== 'none') && (
                      <span className="rounded border border-[#B7791F]/30 bg-[#B7791F]/5 px-1.5 py-0.5 font-mono text-[10px] text-[#B7791F]">
                        {String(log.activeScenario)}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[#667085] tabular-nums">
                    {log.recordedAtIso ? formatTime(String(log.recordedAtIso)) : 'Live'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
