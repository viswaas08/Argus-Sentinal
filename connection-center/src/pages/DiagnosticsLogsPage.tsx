import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Download, Trash2, Copy, Check, Search } from 'lucide-react';
import {
  clearLogs,
  exportLogs,
  getLogConfig,
  readLogs,
  setLogConfig,
  type LogConfig,
  type LogEntry,
  type ServiceStatus,
} from '../services/tauriBridge';

export function DiagnosticsLogsPage({ serviceStatus }: { serviceStatus: ServiceStatus | null }) {
  const [cfg, setCfg] = useState<LogConfig>({
    enabled: true,
    level: 'INFO',
    logDir: 'C:\\ProgramData\\ArgusSentinel\\logs',
  });
  const [stream, setStream] = useState('all');
  const [levelFilter, setLevelFilter] = useState('DEBUG');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setErr(null);
    try {
      const c = await getLogConfig();
      setCfg(c);
      const rows = await readLogs(stream, levelFilter, search, 250);
      setEntries(rows.reverse());
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load logs');
    }
  }, [stream, levelFilter, search]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleToggleEnabled = async (enabled: boolean) => {
    setErr(null);
    try {
      const next = await setLogConfig(enabled, cfg.level);
      setCfg(next);
      setMsg(`Action logging ${enabled ? 'enabled' : 'disabled'}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update logging config');
    }
  };

  const handleLevelChange = async (level: LogConfig['level']) => {
    setErr(null);
    try {
      const next = await setLogConfig(cfg.enabled, level);
      setCfg(next);
      setMsg(`Log level updated to ${level}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update log level');
    }
  };

  const handleExport = async () => {
    setErr(null);
    try {
      const outPath = await exportLogs();
      setMsg(`Redacted logs exported to ${outPath}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Export failed');
    }
  };

  const handleClear = async () => {
    setErr(null);
    try {
      await clearLogs();
      setConfirmClear(false);
      setEntries([]);
      setMsg('Logs cleared.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to clear logs');
    }
  };

  const copyEntry = (idx: number, entry: LogEntry) => {
    navigator.clipboard?.writeText(JSON.stringify(entry, null, 2));
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Diagnostics & Action Logs</h2>
          <p className="text-xs text-slate-400">
            Log Directory: <code>{cfg.logDir}</code> • Host Service:{' '}
            <strong>{serviceStatus?.running ? 'Running' : serviceStatus?.installed ? 'Stopped' : 'Not Installed'}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
          >
            <Download className="h-3.5 w-3.5" /> Export Logs
          </button>
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear Logs
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Confirm Clear All Logs
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-200">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
          {err}
        </div>
      )}

      {/* Controls */}
      <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-4">
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={cfg.enabled}
            onChange={(e) => handleToggleEnabled(e.target.checked)}
          />
          Enable Detailed Action Logging
        </label>

        <div>
          <label className="block text-[11px] text-slate-400">Capture Level</label>
          <select
            aria-label="Capture Level"
            value={cfg.level}
            onChange={(e) => handleLevelChange(e.target.value as LogConfig['level'])}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
          >
            <option value="DEBUG">DEBUG</option>
            <option value="INFO">INFO</option>
            <option value="WARNING">WARNING</option>
            <option value="ERROR">ERROR</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-slate-400">Log Stream</label>
          <select
            aria-label="Log Stream"
            value={stream}
            onChange={(e) => setStream(e.target.value)}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
          >
            <option value="all">All Logs</option>
            <option value="connection-center">connection-center.log</option>
            <option value="installer">installer.log</option>
            <option value="host-agent">host-agent.log</option>
            <option value="ipc">ipc.log</option>
            <option value="recovery">recovery.log</option>
            <option value="errors">errors.log</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-slate-400">Filter Severity</label>
          <select
            aria-label="Filter Severity"
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value)}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
          >
            <option value="DEBUG">DEBUG+</option>
            <option value="INFO">INFO+</option>
            <option value="WARNING">WARNING+</option>
            <option value="ERROR">ERROR Only</option>
          </select>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search logs by action, component, correlationId, or message..."
          className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-xs"
        />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-900 uppercase text-slate-400">
            <tr>
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2">Level</th>
              <th className="px-3 py-2">Component / Action</th>
              <th className="px-3 py-2">Correlation</th>
              <th className="px-3 py-2">Message</th>
              <th className="px-3 py-2">Copy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {entries.map((entry, idx) => (
              <tr key={`${entry.correlationId}-${idx}`}>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-400">{entry.timestamp}</td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      entry.level === 'ERROR'
                        ? 'bg-rose-500/20 text-rose-300'
                        : entry.level === 'WARNING'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {entry.level}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <span className="font-semibold">{entry.component}</span>
                  <div className="text-[11px] text-cyan-300">{entry.action}</div>
                </td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                  {entry.correlationId}
                </td>
                <td className="px-3 py-2 text-slate-200">{entry.message}</td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    aria-label="Copy log entry"
                    onClick={() => copyEntry(idx, entry)}
                    className="rounded p-1 hover:bg-slate-800"
                  >
                    {copiedIdx === idx ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </td>
              </tr>
            ))}
            {entries.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No log entries matching the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
