import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Bot } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

export function AiOperationsPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [predictions, setPredictions] = useState<Record<string, unknown>[]>([]);
  const [tasks, setTasks] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'predictions'), limit(25)),
      (s) => setPredictions(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'agent_tasks'),
        orderBy('createdAt', 'desc'),
        limit(25)
      ),
      (s) => setTasks(s.docs.map((d) => ({ id: d.id, ...d.data() })))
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
        <h1 className="text-2xl font-bold">AI Operations</h1>
        <p className="text-sm text-slate-400">
          Prediction, Detection, Recovery, and Verification worker outputs and task history.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {['Prediction', 'Detection', 'Recovery', 'Verification'].map((name) => (
          <div key={name} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-emerald-400" />
              <h2 className="font-semibold">{name} Agent</h2>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              {tasks.filter((t) => String(t.workerType).toLowerCase() === name.toLowerCase()).length}{' '}
              recorded tasks
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="mb-3 font-semibold">Active Forecasts & Predictions</h2>
        <div className="space-y-2 text-sm">
          {predictions.map((p) => (
            <div key={String(p.id)} className="rounded-lg bg-slate-950 p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold">
                  {String(p.resourceId)} ({String(p.metric)})
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase">
                  Risk: {String(p.riskLevel)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Horizon: {String(p.forecastHorizon)} • Confidence: {String(p.confidence)}
              </p>
              <p className="mt-1 text-xs text-slate-300">{String(p.recommendation || '')}</p>
            </div>
          ))}
          {predictions.length === 0 && (
            <p className="text-xs text-slate-400">No predictions generated yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
