import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Server } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

export function MonitoringPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [metrics, setMetrics] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'agents'), limit(50)), (s) =>
      setAgents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'metrics'),
        orderBy('timestamp', 'desc'),
        limit(25)
      ),
      (s) => setMetrics(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    registerListener(u1);
    registerListener(u2);
    return () => {
      u1();
      u2();
    };
  }, [activeWorkspace, registerListener]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Host Monitoring</h1>
        <p className="text-sm text-slate-400">
          Real-time CPU, memory, disk, network, processes, services, applications, and databases.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {agents.map((a) => {
          const latest = metrics.find((m) => m.agentId === a.id) as
            | Record<string, Record<string, unknown>>
            | undefined;
          return (
            <div key={String(a.id)} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-cyan-400" />
                <h2 className="font-semibold">{String(a.hostname || a.name || a.id)}</h2>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {String(a.os || 'unknown')} • {String(a.osVersion || '')}
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded bg-slate-950 p-2">
                  <span className="text-slate-400">CPU</span>
                  <p className="text-base font-bold">
                    {latest?.cpu?.totalPercent !== undefined ? `${latest.cpu.totalPercent}%` : '—'}
                  </p>
                </div>
                <div className="rounded bg-slate-950 p-2">
                  <span className="text-slate-400">Memory</span>
                  <p className="text-base font-bold">
                    {latest?.memory?.percent !== undefined ? `${latest.memory.percent}%` : '—'}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
        {agents.length === 0 && (
          <p className="text-sm text-slate-400">No hosts reporting telemetry yet.</p>
        )}
      </div>
    </div>
  );
}
