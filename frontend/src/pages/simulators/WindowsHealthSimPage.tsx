import { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  FileText,
  Globe,
  Monitor,
  Play,
  RefreshCw,
  Server,
  Square,
  Zap,
} from 'lucide-react';
import { computeDynamicSimulatorState, useSimulatorSync } from '../../services/simulators/simRuntime';
import { SimulatorTopBar } from '../../components/SimulatorTopBar';
import { SimulatorShell } from '../../components/SimulatorShell';
import { StatusIndicator } from '../../components/ui/ExecutiveUI';

export function WindowsHealthSimPage() {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'processes' | 'services' | 'failure' | 'database' | 'api' | 'events'
  >('overview');
  const [autoTick, setAutoTick] = useState(true);
  const [history, setHistory] = useState<Array<{ cpu: number; mem: number }>>([
    { cpu: 44, mem: 71 },
    { cpu: 46, mem: 72 },
    { cpu: 48, mem: 72 },
  ]);
  const [processes, setProcesses] = useState([
    { id: 'proc-sys', name: 'System', status: 'running', cpu: 2.1, mem: 180 },
    { id: 'proc-iis', name: 'w3wp.exe (IIS)', status: 'running', cpu: 14.5, mem: 420 },
    { id: 'proc-sql', name: 'sqlservr.exe', status: 'running', cpu: 21.0, mem: 1024 },
  ]);
  const [services, setServices] = useState([
    { id: 'win-auth', name: 'Authentication Service', status: 'running' },
    { id: 'win-w3svc', name: 'World Wide Web Publishing', status: 'running' },
    { id: 'win-mssql', name: 'SQL Server (MSSQLSERVER)', status: 'running' },
    { id: 'win-spool', name: 'Print Spooler', status: 'stopped' },
  ]);
  const [events, setEvents] = useState<Array<{ time: string; level: string; msg: string }>>([
    { time: '02:00:00', level: 'info', msg: 'Windows Simulator Center initialized (WHS-79F6C493).' },
  ]);

  const appendEvent = (level: string, msg: string) => {
    setEvents((e) => [{ time: new Date().toLocaleTimeString(), level, msg }, ...e.slice(0, 19)]);
  };

  const { state, setState, syncEnabled, setSyncEnabled, lastSyncedAt, commandLog, pushNow } =
    useSimulatorSync({
      applicationId: 'windows-health-simulator',
      initialState: {
        applicationId: 'windows-health-simulator',
        status: 'healthy',
        simulationMode: true,
        cpuUsagePercent: 48.2,
        memoryUsagePercent: 72.4,
        diskUsagePercent: 42.6,
        averageLatencyMs: 18,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'none',
      },
      onExecuteCommand: (actionId, targetId) => {
        setServices((prev) => prev.map((s) => ({ ...s, status: 'running' })));
        setProcesses((prev) => prev.map((p) => ({ ...p, status: 'running' })));
        setState((prev) => ({
          ...prev,
          status: 'healthy',
          cpuUsagePercent: 41.5,
          memoryUsagePercent: 64.0,
          averageLatencyMs: 16,
          dependencies: { database: 'healthy', network: 'healthy' },
          activeScenario: 'none',
        }));
        appendEvent('info', `Sentinel recovery '${actionId}' executed on '${targetId}'.`);
        return { message: `Virtual Windows action '${actionId}' completed on '${targetId}'.` };
      },
    });

  useEffect(() => {
    if (!autoTick) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      setState((prev) => {
        const next = computeDynamicSimulatorState(prev, tick % 4 === 0);
        setHistory((h) => [
          ...h.slice(-19),
          { cpu: Number(next.cpuUsagePercent || 0), mem: Number(next.memoryUsagePercent || 0) },
        ]);
        return next;
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [autoTick, setState]);

  const applyFailureScenario = (scenario: 'db_fail' | 'svc_crash' | 'mem_leak' | 'healthy') => {
    if (scenario === 'healthy') {
      setServices((prev) => prev.map((s) => ({ ...s, status: 'running' })));
      setState((prev) => ({
        ...prev,
        status: 'healthy',
        cpuUsagePercent: 42.0,
        memoryUsagePercent: 64.0,
        averageLatencyMs: 18,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'none',
      }));
      appendEvent('info', 'All simulated Windows failures cleared.');
    } else if (scenario === 'db_fail') {
      setState((prev) => ({
        ...prev,
        status: 'degraded',
        cpuUsagePercent: 79.4,
        memoryUsagePercent: 89.2,
        averageLatencyMs: 1450,
        dependencies: { database: 'unhealthy', network: 'healthy' },
        activeScenario: 'simulated-sql-pool-exhaustion',
      }));
      appendEvent('critical', 'Failure Lab: Simulated SQL Server connection pool exhausted (1450 ms).');
    } else if (scenario === 'svc_crash') {
      setServices((prev) =>
        prev.map((s) => (s.id === 'win-w3svc' || s.id === 'win-mssql' ? { ...s, status: 'stopped' } : s))
      );
      setState((prev) => ({
        ...prev,
        status: 'unhealthy',
        averageLatencyMs: 890,
        dependencies: { database: 'unhealthy', network: 'healthy' },
        activeScenario: 'critical-windows-services-stopped',
      }));
      appendEvent('critical', 'Failure Lab: W3SVC and MSSQLSERVER transitioned to stopped.');
    } else {
      setState((prev) => ({
        ...prev,
        status: 'degraded',
        memoryUsagePercent: 95.4,
        cpuUsagePercent: 74.0,
        activeScenario: 'iis-worker-memory-leak',
      }));
      appendEvent('warning', 'Failure Lab: IIS worker memory pressure reached 95.4%.');
    }
  };

  const cpuPts = history.map((pt, i) => `${(i / Math.max(1, history.length - 1)) * 300},${100 - pt.cpu}`).join(' ');
  const memPts = history.map((pt, i) => `${(i / Math.max(1, history.length - 1)) * 300},${100 - pt.mem}`).join(' ');

  return (
    <SimulatorShell
      appName="Windows Health"
      appSubtitle="Simulator Center"
      icon={Monitor}
      deviceId="WHS-79F6C493"
      deviceDetail="Windows Server 2022 · Virtual"
      status={String(state.status || 'healthy')}
      lastSyncedAt={lastSyncedAt}
      tabs={[
        { id: 'overview', label: 'Overview', icon: Activity },
        { id: 'processes', label: 'Processes', icon: Cpu },
        { id: 'services', label: 'Services', icon: Server },
        { id: 'failure', label: 'Failure Lab', icon: Zap },
        { id: 'database', label: 'Database', icon: Database },
        { id: 'events', label: 'Event Log', icon: FileText },
        { id: 'api', label: 'API & Integration', icon: Globe },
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
            {autoTick ? 'Live Simulation' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => applyFailureScenario('db_fail')}
            className="rounded-md border border-[#B7791F]/40 bg-[#B7791F]/10 px-2.5 py-1 text-xs font-medium text-[#B7791F] hover:bg-[#B7791F]/20"
          >
            Inject DB Failure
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
      {activeTab === 'overview' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">CPU Utilization</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.cpuUsagePercent ?? 0}%
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Memory Usage</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.memoryUsagePercent ?? 0}%
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Disk Utilization</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.diskUsagePercent ?? 42.6}%
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
              <p className="text-xs text-[#667085]">Database Latency</p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#182230]">
                {state.averageLatencyMs ?? 18} ms
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[#182230]">
                  Performance History (Live 90s Window)
                </h2>
                <div className="flex gap-3 font-mono text-[11px]">
                  <span className="text-[#344B67]">● CPU ({state.cpuUsagePercent}%)</span>
                  <span className="text-[#27845A]">● Memory ({state.memoryUsagePercent}%)</span>
                </div>
              </div>
              <svg viewBox="0 0 300 100" className="h-36 w-full rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2">
                <polyline fill="none" stroke="#344B67" strokeWidth="2" points={cpuPts} />
                <polyline fill="none" stroke="#27845A" strokeWidth="2" points={memPts} />
              </svg>
              <div className="flex justify-between font-mono text-[11px] text-[#667085]">
                <span>Device ID: WHS-79F6C493</span>
                <span>
                  Running Services: {services.filter((s) => s.status === 'running').length} / {services.length}
                </span>
              </div>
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
                      <p className="font-mono font-medium text-[#27845A]">
                        {c.actionId} → {c.targetId} ({c.executedAt})
                      </p>
                      <p className="mt-0.5 text-[#182230]">{c.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'processes' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2 text-xs">
          <h2 className="mb-3 font-display text-sm font-semibold text-[#182230]">
            Simulated Windows Process Inventory
          </h2>
          {processes.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-4 py-2.5"
            >
              <span className="font-mono font-medium text-[#182230]">{p.name}</span>
              <span className="font-mono text-[#667085]">{p.cpu}% CPU · {p.mem} MB</span>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'services' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2 text-xs">
          <h2 className="mb-3 font-display text-sm font-semibold text-[#182230]">
            Simulated Windows Services
          </h2>
          {services.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-4 py-2.5"
            >
              <span className="font-medium text-[#182230]">{s.name}</span>
              <div className="flex items-center gap-2">
                <StatusIndicator
                  tone={s.status === 'running' ? 'healthy' : 'critical'}
                  label={s.status}
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = services.map((x) =>
                      x.id === s.id ? { ...x, status: s.status === 'running' ? 'stopped' : 'running' } : x
                    );
                    setServices(next);
                    setState((prev) => ({
                      ...prev,
                      status: next.some((x) => x.status !== 'running') ? 'degraded' : 'healthy',
                    }));
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#344B67] hover:bg-[#344B67] hover:text-white"
                >
                  {s.status === 'running' ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {s.status === 'running' ? 'Stop' : 'Start'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'failure' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#182230]">
            Failure Lab Scenarios (Active: <span className="font-mono text-[#344B67]">{state.activeScenario}</span>)
          </h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => applyFailureScenario('db_fail')}
              className="rounded-md border border-[#C44747]/40 bg-[#C44747]/10 p-3 text-left font-medium text-[#C44747] hover:bg-[#C44747]/15"
            >
              SQL Pool Exhaustion
            </button>
            <button
              type="button"
              onClick={() => applyFailureScenario('svc_crash')}
              className="rounded-md border border-[#C44747]/40 bg-[#C44747]/10 p-3 text-left font-medium text-[#C44747] hover:bg-[#C44747]/15"
            >
              Stop Critical Services
            </button>
            <button
              type="button"
              onClick={() => applyFailureScenario('mem_leak')}
              className="rounded-md border border-[#B7791F]/40 bg-[#B7791F]/10 p-3 text-left font-medium text-[#B7791F] hover:bg-[#B7791F]/15"
            >
              IIS Memory Pressure (95%)
            </button>
            <button
              type="button"
              onClick={() => applyFailureScenario('healthy')}
              className="rounded-md border border-[#27845A]/40 bg-[#27845A]/10 p-3 text-left font-medium text-[#27845A] hover:bg-[#27845A]/15"
            >
              Restore All Healthy
            </button>
          </div>
        </div>
      )}

      {activeTab === 'database' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-[#182230]">
            Simulated SQL Database Status
          </h2>
          <p className="text-[#667085]">
            Status: <strong className="font-mono uppercase text-[#182230]">{state.dependencies?.database || 'healthy'}</strong> ·
            Latency: <span className="font-mono text-[#182230]">{state.averageLatencyMs} ms</span>
          </p>
        </div>
      )}

      {activeTab === 'api' && (
        <div className="space-y-4">
          <SimulatorTopBar
            apiEndpoint="https://argus-sentinal.web.app/api/sim/windows-health"
            currentState={state}
            onSendCustomMock={(next) => {
              setState(next);
              appendEvent('info', `Custom mock payload sent (CPU ${next.cpuUsagePercent}%, status=${next.status}).`);
              void pushNow();
            }}
          />
          <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                Firestore Sync Payload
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

      {activeTab === 'events' && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2 text-xs">
          <h2 className="mb-2 font-display text-sm font-semibold text-[#182230]">
            Simulated Windows Event Log
          </h2>
          {events.map((ev, i) => (
            <div
              key={i}
              className="flex justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2"
            >
              <span className="text-[#182230]">
                <span className="font-mono font-semibold text-[#344B67]">[{ev.level.toUpperCase()}]</span>{' '}
                {ev.msg}
              </span>
              <span className="font-mono text-[#667085]">{ev.time}</span>
            </div>
          ))}
        </div>
      )}
    </SimulatorShell>
  );
}
