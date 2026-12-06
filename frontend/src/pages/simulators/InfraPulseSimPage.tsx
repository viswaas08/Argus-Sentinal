import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Database,
  Globe,
  Layers,
  Network,
  RefreshCw,
  RotateCcw,
  Server,
  Terminal,
} from 'lucide-react';
import { computeDynamicSimulatorState, useSimulatorSync } from '../../services/simulators/simRuntime';
import { SimulatorTopBar } from '../../components/SimulatorTopBar';
import { SimulatorShell } from '../../components/SimulatorShell';
import { StatusIndicator } from '../../components/ui/ExecutiveUI';

export function InfraPulseSimPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const [latHistory, setLatHistory] = useState<number[]>([152, 155, 154, 158, 154]);
  const [components, setComponents] = useState([
    { id: 'srv-web-01', name: 'Web Server', status: 'offline' },
    { id: 'srv-app-01', name: 'Application Server', status: 'critical' },
    { id: 'srv-db-01', name: 'Database Server', status: 'critical' },
    { id: 'srv-auth-01', name: 'Authentication Server', status: 'critical' },
    { id: 'srv-gw-01', name: 'API Gateway', status: 'critical' },
  ]);
  const [appServices, setAppServices] = useState([
    { id: 'auth-api', name: 'Authentication API', status: 'healthy', lat: 145 },
    { id: 'user-api', name: 'User Management API', status: 'healthy', lat: 132 },
    { id: 'payment-api', name: 'Payment API', status: 'critical', lat: 51 },
    { id: 'notify-svc', name: 'Notification Service', status: 'healthy', lat: 111 },
  ]);

  const { state, setState, syncEnabled, setSyncEnabled, lastSyncedAt, commandLog, pushNow } =
    useSimulatorSync({
      applicationId: 'infrapulse-simulator',
      initialState: {
        applicationId: 'infrapulse-simulator',
        status: 'unhealthy',
        simulationMode: true,
        cpuUsagePercent: 86,
        memoryUsagePercent: 79,
        averageLatencyMs: 154,
        dependencies: { database: 'unhealthy', paymentApi: 'critical' },
        activeScenario: 'multi-server-outage',
      },
      onExecuteCommand: (actionId, targetId) => {
        setComponents((prev) =>
          prev.map((c) =>
            c.id === targetId || actionId === 'recover-all-approved-targets' || targetId === 'all'
              ? { ...c, status: 'healthy' }
              : c
          )
        );
        setAppServices((prev) => prev.map((s) => ({ ...s, status: 'healthy', lat: 95 })));
        setState((prev) => ({
          ...prev,
          status: 'healthy',
          cpuUsagePercent: 34,
          memoryUsagePercent: 48,
          averageLatencyMs: 62,
          dependencies: { database: 'healthy', paymentApi: 'healthy' },
          activeScenario: 'none',
        }));
        return { message: `InfraPulse executed '${actionId}' on '${targetId}'; fleet health updated.` };
      },
    });

  useEffect(() => {
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      setState((prev) => {
        const next = computeDynamicSimulatorState(prev, tick % 4 === 0);
        setLatHistory((h) => [...h.slice(-19), Number(next.averageLatencyMs || 0)]);
        return next;
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [setState]);

  const healthyCount = components.filter((c) => c.status === 'healthy').length;
  const criticalCount = components.filter((c) => c.status === 'critical').length;
  const offlineCount = components.filter((c) => c.status === 'offline').length;

  const recoverAllLocal = () => {
    setComponents((prev) => prev.map((c) => ({ ...c, status: 'healthy' })));
    setAppServices((prev) => prev.map((s) => ({ ...s, status: 'healthy', lat: 88 })));
    setState((prev) => ({
      ...prev,
      status: 'healthy',
      cpuUsagePercent: 32,
      memoryUsagePercent: 46,
      averageLatencyMs: 62,
      dependencies: { database: 'healthy', paymentApi: 'healthy' },
      activeScenario: 'none',
    }));
  };

  const triggerOutage = () => {
    setComponents([
      { id: 'srv-web-01', name: 'Web Server', status: 'offline' },
      { id: 'srv-app-01', name: 'Application Server', status: 'critical' },
      { id: 'srv-db-01', name: 'Database Server', status: 'critical' },
      { id: 'srv-auth-01', name: 'Authentication Server', status: 'critical' },
      { id: 'srv-gw-01', name: 'API Gateway', status: 'critical' },
    ]);
    setAppServices((prev) =>
      prev.map((s) => (s.id === 'payment-api' ? { ...s, status: 'critical', lat: 920 } : s))
    );
    setState((prev) => ({
      ...prev,
      status: 'unhealthy',
      cpuUsagePercent: 92,
      averageLatencyMs: 1180,
      dependencies: { database: 'unhealthy', paymentApi: 'critical' },
      activeScenario: 'multi-server-outage',
    }));
  };

  const latPts = latHistory
    .map((v, i) => `${(i / Math.max(1, latHistory.length - 1)) * 300},${100 - Math.min(95, v / 15)}`)
    .join(' ');

  return (
    <SimulatorShell
      appName="InfraPulse"
      appSubtitle="Simulation Console"
      icon={Activity}
      deviceId="fleet-sim-01"
      deviceDetail="5-node simulated cluster"
      status={String(state.status || 'healthy')}
      lastSyncedAt={lastSyncedAt}
      tabs={[
        { id: 'overview', label: 'Overview', icon: Activity },
        { id: 'servers', label: 'Servers', icon: Server },
        { id: 'apps', label: 'Applications', icon: Layers },
        { id: 'databases', label: 'Databases', icon: Database },
        { id: 'network', label: 'Network', icon: Network },
        { id: 'lab', label: 'Failure Lab', icon: Terminal },
        { id: 'incidents', label: 'Incidents', icon: AlertTriangle },
        { id: 'api', label: 'API & Integration', icon: Globe },
      ]}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={triggerOutage}
            className="rounded-md border border-[#C44747]/40 bg-[#C44747]/10 px-2.5 py-1 text-xs font-medium text-[#C44747] hover:bg-[#C44747]/20"
          >
            Inject Outage
          </button>
          <button
            type="button"
            onClick={() => void pushNow()}
            className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs font-medium text-[#182230] hover:bg-[#F5F7FA]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={recoverAllLocal}
            className="inline-flex items-center gap-1 rounded-md bg-[#344B67] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a3d54]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Recover All
          </button>
        </div>
      }
    >
      {activeTab === 'overview' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Total Servers</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#182230]">
                {components.length}
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Healthy</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#27845A]">
                {healthyCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Critical</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#C44747]">
                {criticalCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Offline</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#B7791F]">
                {offlineCount}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                Infrastructure Performance (Avg Latency: {state.averageLatencyMs} ms)
              </h2>
              <svg viewBox="0 0 300 100" className="h-32 w-full rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2">
                <polyline fill="none" stroke="#344B67" strokeWidth="2" points={latPts} />
              </svg>
              <div className="space-y-1.5 text-xs">
                {components.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2"
                  >
                    <span className="font-medium text-[#182230]">
                      {c.name} <span className="font-mono text-[10px] text-[#667085]">({c.id})</span>
                    </span>
                    <StatusIndicator
                      tone={c.status === 'healthy' ? 'healthy' : c.status === 'offline' ? 'warning' : 'critical'}
                      label={c.status}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4">
              <div className="space-y-2 text-xs">
                <h2 className="font-display text-sm font-semibold text-[#182230]">
                  Application Services
                </h2>
                {appServices.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2"
                  >
                    <span className="text-[#182230]">
                      {s.name} <span className="font-mono text-[#667085]">({s.lat} ms)</span>
                    </span>
                    <StatusIndicator
                      tone={s.status === 'healthy' ? 'healthy' : 'critical'}
                      label={s.status}
                    />
                  </div>
                ))}
              </div>
              <div className="space-y-2 border-t border-[#E4E7EC] pt-3 text-xs">
                <h2 className="font-display text-sm font-semibold text-[#182230]">
                  Recovery Commands from Argus ({commandLog.length})
                </h2>
                {commandLog.length === 0 ? (
                  <p className="text-[#667085]">
                    No recovery commands received from Argus Sentinel yet.
                  </p>
                ) : (
                  commandLog.map((c) => (
                    <div key={c.id} className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 p-2.5">
                      <p className="font-mono font-medium text-[#27845A]">
                        {c.actionId} → {c.targetId} ({c.executedAt})
                      </p>
                      <p className="mt-0.5 text-[#182230]">{c.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {(activeTab === 'servers' || activeTab === 'incidents') && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2 text-xs">
          <h2 className="mb-2 font-display text-sm font-semibold text-[#182230]">
            Virtual Server Fleet &amp; Active Fault Controls
          </h2>
          {components.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-4 py-2.5"
            >
              <span className="font-medium text-[#182230]">
                {c.name} <span className="font-mono text-[#667085]">({c.id})</span>
              </span>
              <div className="flex items-center gap-2">
                <StatusIndicator
                  tone={c.status === 'healthy' ? 'healthy' : 'critical'}
                  label={c.status}
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = components.map((x) =>
                      x.id === c.id ? { ...x, status: x.status === 'healthy' ? 'critical' : 'healthy' } : x
                    );
                    setComponents(next);
                    setState((prev) => ({
                      ...prev,
                      status: next.some((x) => x.status !== 'healthy') ? 'unhealthy' : 'healthy',
                    }));
                  }}
                  className="rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#344B67] hover:bg-[#344B67] hover:text-white"
                >
                  Toggle Fault
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(activeTab === 'apps' || activeTab === 'databases' || activeTab === 'network' || activeTab === 'lab') && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
          <h2 className="font-display text-sm font-semibold capitalize text-[#182230]">
            {activeTab} &amp; Failure Controls
          </h2>
          <p className="font-mono text-[#667085]">
            Database dependency: {state.dependencies?.database || 'healthy'} · Payment API:{' '}
            {state.dependencies?.paymentApi || 'healthy'}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={triggerOutage}
              className="rounded-md bg-[#C44747] px-3.5 py-2 font-semibold text-white hover:bg-[#a93b3b]"
            >
              Trigger Fleet Outage
            </button>
            <button
              type="button"
              onClick={recoverAllLocal}
              className="rounded-md bg-[#27845A] px-3.5 py-2 font-semibold text-white hover:bg-[#216f4c]"
            >
              Restore Fleet Healthy
            </button>
          </div>
        </div>
      )}

      {activeTab === 'api' && (
        <div className="space-y-4">
          <SimulatorTopBar
            apiEndpoint="https://argus-sentinal.web.app/api/sim/infrapulse"
            currentState={state}
            onSendCustomMock={(next) => {
              setState(next);
              void pushNow();
            }}
          />
          <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                Live Firestore Sync Payload
              </h2>
              <label className="flex items-center gap-2 text-[#667085]">
                <input
                  type="checkbox"
                  checked={syncEnabled}
                  onChange={(e) => setSyncEnabled(e.target.checked)}
                />
                Auto-Sync Enabled
              </label>
            </div>
            <pre className="overflow-x-auto rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3 font-mono text-[#182230]">
              {JSON.stringify(state, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </SimulatorShell>
  );
}
