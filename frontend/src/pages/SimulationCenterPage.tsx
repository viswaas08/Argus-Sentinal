import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Activity, RefreshCw } from 'lucide-react';
import { db } from '../lib/firebase';
import { useTenant } from '../contexts/TenantContext';
import type { SimApplicationRecord } from './ApplicationsPage';

export function SimulationCenterPage() {
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const [apps, setApps] = useState<SimApplicationRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [simStatus, setSimStatus] = useState<Record<string, unknown> | null>(null);
  const [components, setComponents] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    return onSnapshot(collection(firestore, 'organizations', orgId, 'applications'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SimApplicationRecord);
      setApps(list);
      if (!selectedId && list.length > 0) setSelectedId(list[0].applicationId || list[0].id);
    });
  }, [orgId, selectedId]);

  const selected = apps.find((a) => (a.applicationId || a.id) === selectedId) || null;

  const refreshSimulatorState = async () => {
    if (!selected?.baseUrl) return;
    setLoading(true);
    setError(null);
    try {
      const clean = selected.baseUrl.replace(/\/+$/, '');
      const [statusResp, compResp] = await Promise.all([
        fetch(`${clean}/api/monitoring/status`, { redirect: 'error' }),
        fetch(`${clean}/api/monitoring/components`, { redirect: 'error' }),
      ]);
      const statusJson = (await statusResp.json()) as Record<string, unknown>;
      const compJson = (await compResp.json()) as Record<string, unknown>;
      setSimStatus((statusJson.data as Record<string, unknown>) || statusJson);
      const compData = (compJson.data as Record<string, unknown>) || {};
      setComponents(Array.isArray(compData.components) ? (compData.components as Array<Record<string, unknown>>) : []);
    } catch (err) {
      setError(
        err instanceof TypeError
          ? 'CORS or network error reading simulator API from browser.'
          : err instanceof Error
          ? err.message
          : 'Failed to read simulator state.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Simulation Center</h1>
          <p className="mt-1 text-sm text-slate-400">
            Read-only operational view of each simulator&apos;s authoritative state (<code>simulationMode: true</code>).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
          >
            {apps.map((a) => (
              <option key={a.applicationId || a.id} value={a.applicationId || a.id}>
                {a.displayName}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selected?.baseUrl || loading}
            onClick={refreshSimulatorState}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Fetch Live State
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {!selected?.baseUrl ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
          Configure and validate an application HTTPS URL in the Applications page first.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Activity className="h-4 w-4 text-cyan-400" />
              Simulator Status Snapshot
            </div>
            {simStatus ? (
              <pre className="overflow-x-auto text-xs text-slate-300">
                {JSON.stringify(simStatus, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-slate-400">Click Fetch Live State to query <code>/api/monitoring/status</code>.</p>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white">Components ({components.length})</h2>
            {components.length === 0 ? (
              <p className="text-xs text-slate-400">No component records loaded yet.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {components.map((c, idx) => (
                  <div
                    key={String(c.componentId || idx)}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2"
                  >
                    <span className="font-medium text-white">{String(c.name || c.componentId)}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 uppercase text-cyan-300">
                      {String(c.status || 'unknown')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
