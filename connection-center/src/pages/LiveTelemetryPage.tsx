import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, Cpu, HardDrive, MemoryStick, RefreshCw, Sparkles } from 'lucide-react';
import { invokeHostIpc } from '../services/tauriBridge';

interface ProcessItem {
  pid: number;
  name: string;
  cpu_percent: number;
  memory_bytes: number;
}

interface HungAppItem {
  pid: number;
  process_name: string;
  window_title: string;
}

interface LocalIncidentItem {
  fingerprint: string;
  incidentType: string;
  target: string;
  severity: string;
  status: string;
  evidence: string;
  automatedResolution: string;
}

interface DiskItem {
  mount: string;
  usedPercent?: number;
  used_percent?: number;
}

interface LiveTelemetryPayload {
  enrolled?: boolean;
  hardware?: {
    hostname?: string;
    cpu_percent?: number;
    memory_percent?: number;
    used_memory_bytes?: number;
    total_memory_bytes?: number;
    disks?: DiskItem[];
  };
  topProcesses?: ProcessItem[];
  hungApps?: HungAppItem[];
  localIncidents?: LocalIncidentItem[];
}

export function LiveTelemetryPage() {
  const [data, setData] = useState<LiveTelemetryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadTelemetry = async () => {
    try {
      const resp = await invokeHostIpc('get_live_telemetry');
      if (resp.ok && resp.data) {
        setData(resp.data as unknown as LiveTelemetryPayload);
        setError(null);
      } else {
        setError(resp.error || 'Unable to query live telemetry from ArgusHostAgent.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live telemetry query failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTelemetry();
    const timer = window.setInterval(() => {
      void loadTelemetry();
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const hw = data?.hardware;
  const procs = data?.topProcesses || [];
  const hungApps = data?.hungApps || [];
  const incidents = data?.localIncidents || [];
  const usedGb = hw?.used_memory_bytes ? (hw.used_memory_bytes / (1024 * 1024 * 1024)).toFixed(1) : '0.0';
  const totalGb = hw?.total_memory_bytes ? (hw.total_memory_bytes / (1024 * 1024 * 1024)).toFixed(1) : '0.0';

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-100">Live Telemetry &amp; App Health</h2>
          <p className="text-sm text-slate-400">
            Real-time CPU, RAM, disk, high-resource processes, not-responding apps, and automated AI resolution notes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTelemetry()}
          className="inline-flex items-center gap-2 rounded-md border border-[#262B36] bg-[#161920] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-orange-500/40 hover:text-orange-400"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-lg border border-[#262B36] bg-[#161920] p-6 text-sm text-slate-400">
          Collecting live host telemetry...
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-[#262B36] bg-[#161920] p-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Cpu className="h-4 w-4 text-orange-400" /> CPU Utilization
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-100">
                {Number(hw?.cpu_percent || 0).toFixed(1)}%
              </p>
            </div>
            <div className="rounded-lg border border-[#262B36] bg-[#161920] p-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <MemoryStick className="h-4 w-4 text-orange-400" /> Memory (RAM)
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-100">
                {Number(hw?.memory_percent || 0).toFixed(1)}%
              </p>
              <p className="text-xs text-slate-400">{usedGb} / {totalGb} GB</p>
            </div>
            <div className="rounded-lg border border-[#262B36] bg-[#161920] p-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <HardDrive className="h-4 w-4 text-orange-400" /> Disk Volumes
              </div>
              <div className="mt-2 space-y-1 text-xs text-slate-200">
                {(hw?.disks || []).slice(0, 3).map((d) => (
                  <div key={d.mount} className="flex justify-between">
                    <span className="font-mono">{d.mount}</span>
                    <span>{Number(d.usedPercent ?? d.used_percent ?? 0).toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#262B36] bg-[#161920] p-5">
            <div className="mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Not Responding Applications ({hungApps.length})
              </h3>
            </div>
            {hungApps.length === 0 ? (
              <p className="text-xs text-emerald-400">All visible desktop applications are responding normally.</p>
            ) : (
              <div className="space-y-2">
                {hungApps.map((h) => (
                  <div
                    key={`${h.pid}-${h.window_title}`}
                    className="flex items-center justify-between rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-red-200">{h.window_title}</p>
                      <p className="text-red-300/80">{h.process_name} (PID {h.pid})</p>
                    </div>
                    <span className="rounded bg-red-500/20 px-2 py-0.5 font-semibold text-red-300">
                      Not Responding
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[#262B36] bg-[#161920] p-5">
            <div className="mb-3 flex items-center gap-2">
              <Activity className="h-4 w-4 text-orange-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                High-Resource Using Apps &amp; Processes ({procs.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#262B36] text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Process</th>
                    <th className="py-2 pr-3">PID</th>
                    <th className="py-2 pr-3">CPU %</th>
                    <th className="py-2">RAM (MB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#262B36]">
                  {procs.map((p) => {
                    const highCpu = p.cpu_percent >= 50;
                    const ramMb = p.memory_bytes / (1024 * 1024);
                    return (
                      <tr key={p.pid} className="text-slate-200">
                        <td className="py-2 pr-3 font-medium">{p.name}</td>
                        <td className="py-2 pr-3 font-mono text-slate-400">{p.pid}</td>
                        <td className={`py-2 pr-3 font-semibold ${highCpu ? 'text-amber-400' : 'text-slate-200'}`}>
                          {p.cpu_percent.toFixed(1)}%
                        </td>
                        <td className="py-2">{ramMb.toFixed(1)} MB</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-[#262B36] bg-[#161920] p-5">
            <div className="mb-3 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-orange-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Detected Issues &amp; Automated AI Resolution Notes ({incidents.length})
              </h3>
            </div>
            {incidents.length === 0 ? (
              <p className="text-xs text-slate-400">No active resource or application faults detected locally.</p>
            ) : (
              <div className="space-y-3">
                {incidents.map((inc) => (
                  <div
                    key={inc.fingerprint}
                    className="rounded-md border border-[#262B36] bg-[#0F1115] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">
                        [{inc.severity}] {inc.incidentType} · {inc.target}
                      </span>
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">{inc.status}</span>
                    </div>
                    <p className="mt-2 text-slate-300">
                      <strong className="text-orange-400">Automated Resolution Note:</strong>{' '}
                      {inc.automatedResolution}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
