import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Server } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';

export function MonitoringPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [metrics, setMetrics] = useState<Record<string, unknown>[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'agents'), limit(50)), (s) => {
      const list = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      setAgents(list);
      if (list.length > 0) setSelectedAgentId((prev) => prev || String(list[0].id));
    });
    const u2 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'metrics'),
        orderBy('timestamp', 'desc'),
        limit(50)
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

  const selectedAgent = agents.find((a) => String(a.id) === selectedAgentId);
  const agentMetrics = metrics.filter((m) => m.agentId === selectedAgentId);
  const latest = agentMetrics[0] as Record<string, unknown> | undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Host Monitoring</h1>
        <p className="text-sm text-slate-400">
          Heartbeat-derived host health, CPU, memory, disk, network, processes, and services.
        </p>
      </div>

      {agents.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          No hosts registered in this workspace yet. Enroll a host from the Agents page.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-2">
            {agents.map((a) => {
              const status = deriveAgentStatus(
                a.status as string | undefined,
                a.lastHeartbeat as string | undefined
              );
              const active = String(a.id) === selectedAgentId;
              return (
                <button
                  key={String(a.id)}
                  type="button"
                  onClick={() => setSelectedAgentId(String(a.id))}
                  className={`flex w-full items-center justify-between rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-cyan-500/60 bg-cyan-500/10'
                      : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Server className="h-4 w-4 text-cyan-400" />
                    <div>
                      <p className="text-sm font-semibold">
                        {String(a.hostname || a.name || a.id)}
                      </p>
                      <p className="text-xs text-slate-400">{String(a.os || 'unknown')}</p>
                    </div>
                  </div>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">{status}</span>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900/50 p-6 space-y-4">
            {selectedAgent ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <h2 className="text-lg font-bold">
                      {String(selectedAgent.hostname || selectedAgent.name)}
                    </h2>
                    <p className="text-xs text-slate-400">
                      Agent v{String(selectedAgent.agentVersion || '1.0.0')} • Last Heartbeat:{' '}
                      {String(selectedAgent.lastHeartbeat || 'Never')}
                    </p>
                  </div>
                </div>

                {latest ? (
                  <div className="grid gap-3 sm:grid-cols-3 text-sm">
                    <div className="rounded-lg bg-slate-950 p-3">
                      <span className="text-xs text-slate-400">CPU Utilization</span>
                      <p className="mt-1 text-xl font-bold">
                        {String((latest.cpu as Record<string, unknown>)?.totalPercent ?? '—')}%
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-950 p-3">
                      <span className="text-xs text-slate-400">Memory Utilization</span>
                      <p className="mt-1 text-xl font-bold">
                        {String((latest.memory as Record<string, unknown>)?.percent ?? '—')}%
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-950 p-3">
                      <span className="text-xs text-slate-400">Snapshots Recorded</span>
                      <p className="mt-1 text-xl font-bold">{agentMetrics.length}</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-400">
                    Waiting for telemetry snapshots from this host agent.
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-400">Select a host to inspect telemetry.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
