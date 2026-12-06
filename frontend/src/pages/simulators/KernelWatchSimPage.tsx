import { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  Square,
  Terminal,
  Thermometer,
  Zap,
} from 'lucide-react';
import { computeDynamicSimulatorState, useSimulatorSync } from '../../services/simulators/simRuntime';
import { SimulatorTopBar } from '../../components/SimulatorTopBar';
import { SimulatorShell } from '../../components/SimulatorShell';
import { ScenarioLabPanel } from '../../components/ScenarioLabPanel';
import { StatusIndicator } from '../../components/ui/ExecutiveUI';

interface LinuxService {
  id: string;
  name: string;
  status: 'running' | 'failed' | 'stopped';
  cpu: number;
  mem: number;
}

export function KernelWatchSimPage() {
  const [activeTab, setActiveTab] = useState<'overview' | 'services' | 'database' | 'simulator' | 'api'>('overview');
  const [autoTick, setAutoTick] = useState(true);
  const [history, setHistory] = useState<Array<{ t: string; cpu: number; mem: number; lat: number }>>([
    { t: '02:00:00', cpu: 29, mem: 44, lat: 21 },
    { t: '02:00:05', cpu: 31, mem: 45, lat: 23 },
    { t: '02:00:10', cpu: 33, mem: 46, lat: 24 },
  ]);
  const [services, setServices] = useState<LinuxService[]>([
    { id: 'linux-web', name: 'nginx.service', status: 'running', cpu: 4.2, mem: 128 },
    { id: 'linux-api', name: 'argus-demo-api.service', status: 'running', cpu: 11.4, mem: 256 },
    { id: 'linux-db', name: 'postgresql.service', status: 'running', cpu: 14.8, mem: 512 },
    { id: 'linux-worker', name: 'queue-worker.service', status: 'failed', cpu: 0, mem: 0 },
  ]);
  const [dbPool, setDbPool] = useState({
    status: 'healthy',
    responseTimeMs: 12,
    activeConnections: 6,
    idleConnections: 14,
    maxConnections: 50,
    timeouts: 0,
  });

  const { state, setState, syncEnabled, setSyncEnabled, lastSyncedAt, commandLog, syncError, pushNow } =
    useSimulatorSync({
      applicationId: 'kernelwatch-linux',
      initialState: {
        applicationId: 'kernelwatch-linux',
        status: 'healthy',
        simulationMode: true,
        cpuUsagePercent: 31,
        memoryUsagePercent: 44,
        diskUsagePercent: 58,
        averageLatencyMs: 22,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'none',
      },
      onExecuteCommand: (actionId, targetId) => {
        if (actionId === 'restart-simulated-service' || actionId === 'start-simulated-service') {
          setServices((prev) =>
            prev.map((s) =>
              s.id === targetId || targetId === 'all' || s.status !== 'running'
                ? { ...s, status: 'running', cpu: 5.1, mem: 164 }
                : s
            )
          );
          setDbPool((p) => ({ ...p, status: 'healthy', responseTimeMs: 11, activeConnections: 5, timeouts: 0 }));
          setState((prev) => ({
            ...prev,
            status: 'healthy',
            cpuUsagePercent: 31,
            memoryUsagePercent: 44,
            averageLatencyMs: 19,
            dependencies: { database: 'healthy', network: 'healthy' },
            activeScenario: 'none',
          }));
          return { message: `Executed ${actionId} on ${targetId}; services restored to running.` };
        }
        if (actionId === 'reconnect-simulated-database') {
          setDbPool((p) => ({ ...p, status: 'healthy', responseTimeMs: 11, activeConnections: 6, timeouts: 0 }));
          setState((prev) => ({
            ...prev,
            status: 'healthy',
            averageLatencyMs: 18,
            dependencies: { ...(prev.dependencies || {}), database: 'healthy' },
            activeScenario: 'none',
          }));
          return { message: `Database connection pool restored (${targetId}).` };
        }
        return { message: `Executed ${actionId} on ${targetId}.` };
      },
    });

  // Live telemetry ticker with dynamic status transitions
  useEffect(() => {
    if (!autoTick) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      setState((prev) => {
        const next = computeDynamicSimulatorState(prev, tick % 4 === 0);
        setHistory((h) => [
          ...h.slice(-19),
          {
            t: new Date().toLocaleTimeString(),
            cpu: Number(next.cpuUsagePercent || 0),
            mem: Number(next.memoryUsagePercent || 0),
            lat: Number(next.averageLatencyMs || 0),
          },
        ]);
        return next;
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [autoTick, setState]);

  const applyScenario = (scenario: 'healthy' | 'cpu_spike' | 'db_exhaustion' | 'net_degraded') => {
    if (scenario === 'healthy') {
      setServices((prev) => prev.map((s) => ({ ...s, status: 'running', cpu: 5.2, mem: 180 })));
      setDbPool({ status: 'healthy', responseTimeMs: 10, activeConnections: 6, idleConnections: 14, maxConnections: 50, timeouts: 0 });
      setState((prev) => ({
        ...prev,
        status: 'healthy',
        cpuUsagePercent: 29,
        memoryUsagePercent: 43,
        averageLatencyMs: 19,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'none',
      }));
    } else if (scenario === 'cpu_spike') {
      setServices((prev) => prev.map((s) => (s.id === 'linux-worker' ? { ...s, status: 'failed', cpu: 0 } : { ...s, cpu: 28 })));
      setState((prev) => ({
        ...prev,
        status: 'degraded',
        cpuUsagePercent: 93,
        memoryUsagePercent: 78,
        averageLatencyMs: 340,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'cpu-saturation',
      }));
    } else if (scenario === 'db_exhaustion') {
      setDbPool({ status: 'unhealthy', responseTimeMs: 1420, activeConnections: 50, idleConnections: 0, maxConnections: 50, timeouts: 14 });
      setState((prev) => ({
        ...prev,
        status: 'unhealthy',
        cpuUsagePercent: 86,
        memoryUsagePercent: 85,
        averageLatencyMs: 1420,
        dependencies: { database: 'unhealthy', network: 'healthy' },
        activeScenario: 'db-pool-exhaustion',
      }));
    } else {
      setState((prev) => ({
        ...prev,
        status: 'degraded',
        averageLatencyMs: 680,
        dependencies: { database: 'healthy', network: 'degraded' },
        activeScenario: 'high-packet-loss',
      }));
    }
  };

  const toggleService = (id: string, nextStatus: LinuxService['status']) => {
    const updated = services.map((s) =>
      s.id === id ? { ...s, status: nextStatus, cpu: nextStatus === 'running' ? 4.8 : 0, mem: nextStatus === 'running' ? 160 : 0 } : s
    );
    setServices(updated);
    const anyFailed = updated.some((s) => s.status !== 'running');
    setState((prev) => ({
      ...prev,
      status: anyFailed ? 'degraded' : 'healthy',
      activeScenario: anyFailed ? 'service-stopped-or-failed' : 'none',
    }));
  };

  const cpuPoints = history.map((pt, i) => `${(i / Math.max(1, history.length - 1)) * 300},${100 - pt.cpu}`).join(' ');
  const memPoints = history.map((pt, i) => `${(i / Math.max(1, history.length - 1)) * 300},${100 - pt.mem}`).join(' ');

  return (
    <SimulatorShell
      appName="KernelWatch"
      appSubtitle="Linux Simulator"
      icon={Terminal}
      deviceId="linux-sim-7f3a9c21"
      deviceDetail="Ubuntu 24.04 LTS · x86_64"
      status={String(state.status || 'healthy')}
      lastSyncedAt={lastSyncedAt}
      tabs={[
        { id: 'overview', label: 'Overview', icon: Activity },
        { id: 'services', label: 'Services', icon: Server },
        { id: 'database', label: 'Database', icon: Database },
        { id: 'simulator', label: 'Failure Lab', icon: Zap },
        { id: 'api', label: 'API & Integration', icon: Settings },
      ]}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as typeof activeTab)}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoTick((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
              autoTick
                ? 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]'
                : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]'
            }`}
          >
            {autoTick ? 'Live Tick On' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => applyScenario('db_exhaustion')}
            className="rounded-md border border-[#B7791F]/40 bg-[#B7791F]/10 px-2.5 py-1 text-xs font-medium text-[#B7791F] hover:bg-[#B7791F]/20"
          >
            Inject Fault
          </button>
          <button
            type="button"
            onClick={() => void pushNow()}
            className="inline-flex items-center gap-1 rounded-md bg-[#344B67] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a3d54]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sync Now
          </button>
        </div>
      }
    >
      {syncError && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 p-3 text-xs text-[#C44747]">
          {syncError}
        </div>
      )}

      {activeTab === 'overview' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#667085]">
                <span>CPU Utilization</span>
                <Cpu className="h-4 w-4 text-[#54799F]" />
              </div>
              <p className="font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.cpuUsagePercent ?? 0}%
              </p>
              <div className="h-1.5 rounded-full bg-[#F5F7FA]">
                <div
                  className="h-1.5 rounded-full bg-[#344B67]"
                  style={{ width: `${Math.min(100, Number(state.cpuUsagePercent || 0))}%` }}
                />
              </div>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#667085]">
                <span>Memory Usage</span>
                <Server className="h-4 w-4 text-[#54799F]" />
              </div>
              <p className="font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.memoryUsagePercent ?? 0}%
              </p>
              <div className="h-1.5 rounded-full bg-[#F5F7FA]">
                <div
                  className="h-1.5 rounded-full bg-[#54799F]"
                  style={{ width: `${Math.min(100, Number(state.memoryUsagePercent || 0))}%` }}
                />
              </div>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#667085]">
                <span>Disk Utilization</span>
                <HardDrive className="h-4 w-4 text-[#B7791F]" />
              </div>
              <p className="font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.diskUsagePercent ?? 58}%
              </p>
              <div className="h-1.5 rounded-full bg-[#F5F7FA]">
                <div
                  className="h-1.5 rounded-full bg-[#B7791F]"
                  style={{ width: `${Math.min(100, Number(state.diskUsagePercent || 58))}%` }}
                />
              </div>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#667085]">
                <span>API / DB Latency</span>
                <Thermometer className="h-4 w-4 text-[#27845A]" />
              </div>
              <p className="font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.averageLatencyMs ?? 24} ms
              </p>
              <p className="font-mono text-[11px] text-[#667085]">
                DB: {state.dependencies?.database || 'healthy'}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[#182230]">
                  Resource Utilization (Simulated Samples)
                </h2>
                <div className="flex gap-3 font-mono text-[11px]">
                  <span className="text-[#344B67]">● CPU ({state.cpuUsagePercent}%)</span>
                  <span className="text-[#54799F]">● Memory ({state.memoryUsagePercent}%)</span>
                </div>
              </div>
              <svg viewBox="0 0 300 100" className="h-36 w-full rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2">
                <polyline fill="none" stroke="#344B67" strokeWidth="2" points={cpuPoints} />
                <polyline fill="none" stroke="#54799F" strokeWidth="2" points={memPoints} />
              </svg>
            </div>

            <div className="lg:col-span-5 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                Recovery Activity from Argus ({commandLog.length})
              </h2>
              {commandLog.length === 0 ? (
                <p className="text-xs text-[#667085]">
                  No recovery commands received from Argus Sentinel yet.
                </p>
              ) : (
                <div className="space-y-2 text-xs">
                  {commandLog.map((c) => (
                    <div key={c.id} className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 p-2.5">
                      <div className="flex justify-between font-mono font-medium text-[#27845A]">
                        <span>{c.actionId} → {c.targetId}</span>
                        <span>{c.executedAt}</span>
                      </div>
                      <p className="mt-1 text-[#182230]">{c.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'services' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#182230]">
            Simulated Systemd Services
          </h2>
          <div className="space-y-2 text-xs">
            {services.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-4 py-3"
              >
                <div>
                  <p className="font-mono font-semibold text-[#182230]">{s.name}</p>
                  <p className="font-mono text-[#667085]">CPU: {s.cpu}% · Mem: {s.mem} MB</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusIndicator
                    tone={s.status === 'running' ? 'healthy' : 'critical'}
                    label={s.status}
                  />
                  <button
                    type="button"
                    onClick={() => toggleService(s.id, 'running')}
                    className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#27845A] hover:bg-[#27845A]/10"
                  >
                    <Play className="h-3 w-3" /> Start
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleService(s.id, 'stopped')}
                    className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#C44747] hover:bg-[#C44747]/10"
                  >
                    <Square className="h-3 w-3" /> Stop
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'database' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#182230]">
              Simulated PostgreSQL Pool
            </h2>
            <button
              type="button"
              onClick={() => applyScenario('healthy')}
              className="inline-flex items-center gap-1 rounded-md bg-[#344B67] px-3 py-1.5 font-semibold text-white hover:bg-[#2a3d54]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Pool Healthy
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
              <span className="text-[#667085]">Status</span>
              <p className="mt-1 font-display text-lg font-bold uppercase text-[#182230]">
                {dbPool.status}
              </p>
            </div>
            <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
              <span className="text-[#667085]">Response Time</span>
              <p className="mt-1 font-display text-lg font-bold tabular-nums text-[#182230]">
                {dbPool.responseTimeMs} ms
              </p>
            </div>
            <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
              <span className="text-[#667085]">Active / Max Pool</span>
              <p className="mt-1 font-display text-lg font-bold tabular-nums text-[#182230]">
                {dbPool.activeConnections} / {dbPool.maxConnections}
              </p>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'simulator' && (
        <ScenarioLabPanel
          deviceName="KernelWatch Linux Simulator"
          activeScenario={String(state.activeScenario || 'none')}
          scenarios={[
            {
              id: 'cpu_spike',
              name: 'CPU Saturation Spike',
              category: 'CPU Pressure',
              description: 'Simulates runaway worker thread pushing CPU to ~93% and failing queue-worker.service.',
              affectedComponent: 'queue-worker.service / CPU',
              expectedMetrics: 'CPU ~93%, status degraded',
              expectedIncidentType: 'cpu_saturation',
              resetBehavior: 'Manual reset or restart-simulated-service recovery',
            },
            {
              id: 'db_exhaustion',
              name: 'PostgreSQL Pool Exhaustion',
              category: 'Database Degradation',
              description: 'Saturates all 50/50 database pool connections and spikes query latency to ~1420 ms.',
              affectedComponent: 'postgresql.service / DB Pool',
              expectedMetrics: 'Latency ~1420 ms, DB unhealthy',
              expectedIncidentType: 'db_pool_exhaustion',
              resetBehavior: 'Manual reset or reconnect-simulated-database recovery',
            },
            {
              id: 'net_degraded',
              name: 'Network Packet Loss & Jitter',
              category: 'Network Latency',
              description: 'Injects 680 ms RTT latency and degrades virtual NIC health.',
              affectedComponent: 'Virtual NIC / Network',
              expectedMetrics: 'Latency ~680 ms, network degraded',
              expectedIncidentType: 'network_degradation',
              resetBehavior: 'Manual reset or restart-simulated-service recovery',
            },
          ]}
          onInjectScenario={(id) => applyScenario(id as 'cpu_spike' | 'db_exhaustion' | 'net_degraded')}
          onResetHealthy={() => applyScenario('healthy')}
        />
      )}

      {activeTab === 'api' && (
        <div className="space-y-4">
          <SimulatorTopBar
            apiEndpoint="https://argus-sentinal.web.app/api/sim/kernelwatch"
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
