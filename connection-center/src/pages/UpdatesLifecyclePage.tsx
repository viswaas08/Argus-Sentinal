import { useState } from 'react';
import { RefreshCw, Wrench, Trash2 } from 'lucide-react';
import { invokeHostIpc, type ServiceStatus } from '../services/tauriBridge';

export function UpdatesLifecyclePage({ serviceStatus }: { serviceStatus: ServiceStatus | null }) {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const checkUpdates = async () => {
    const res = await invokeHostIpc('check_updates', { currentVersion: '1.0.0' });
    setStatusMsg(res.ok ? 'Connection Center and Host Service (v1.0.0) are up to date and compatible.' : 'Update check failed.');
  };

  const repairService = async () => {
    await invokeHostIpc('request_safe_service_restart', { mode: 'repair' });
    setStatusMsg('Host Service repair/restart requested safely (agent identity preserved).');
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Updates & Lifecycle Management</h2>
        <p className="text-sm text-slate-400">
          Routine upgrades preserve machine UID, enrollment binding, protected credentials, and
          offline queue data.
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm text-cyan-200">
          {statusMsg}
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">Host Service Version</span>
          <span className="font-semibold">{serviceStatus?.version || '1.0.0'}</span>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={checkUpdates}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950"
          >
            <RefreshCw className="h-4 w-4" /> Check for Updates
          </button>
          <button
            onClick={repairService}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
          >
            <Wrench className="h-4 w-4" /> Repair Service
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 space-y-3">
        <h3 className="font-semibold">Uninstall Options</h3>
        <p className="text-xs text-slate-400">
          Uninstalling the desktop UI alone keeps background Host Service monitoring active and
          never deletes cloud audit history.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={() =>
              setStatusMsg('Desktop-only uninstall selected: Host Service & cloud history preserved.')
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" /> Desktop-Only Uninstall
          </button>
          <button
            onClick={() =>
              setStatusMsg('Full uninstall selected: removes Desktop UI and local Host Service (cloud records preserved).')
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" /> Full Local Uninstall
          </button>
        </div>
      </div>
    </div>
  );
}
