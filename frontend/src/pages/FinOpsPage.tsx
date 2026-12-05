import { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, query, setDoc, updateDoc } from 'firebase/firestore';
import { Coins, Check, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

export function FinOpsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [recs, setRecs] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', orgId, 'optimization_recommendations'), limit(50)),
      (s) => setRecs(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const decide = async (recId: string, approve: boolean) => {
    if (!activeWorkspace || !user || !db || !permissions.canApproveRecovery) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'organizations', orgId, 'optimization_recommendations', recId), {
      status: approve ? 'approved' : 'rejected',
      decidedByUid: user.uid,
      decidedAt: now,
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: approve ? 'finops.approved' : 'finops.rejected',
      targetType: 'optimization_recommendation',
      targetId: recId,
      details: {},
      createdAt: now,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Cost Optimization & FinOps</h1>
        <p className="text-sm text-slate-400">
          Evidence-backed utilization recommendations. Infrastructure changes require human
          approval.
        </p>
      </div>

      <div className="space-y-4">
        {recs.map((r) => (
          <div key={String(r.id)} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins className="h-4 w-4 text-amber-400" />
                <h2 className="font-semibold">{String(r.proposedChange)}</h2>
              </div>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">
                {String(r.status)} • Risk: {String(r.risk)} • Confidence: {String(r.confidence)}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Resource: {String(r.resourceId)} ({String(r.allocation)}) • Observed:{' '}
              {String(r.observedUtilization)}
            </p>
            <p className="mt-1 text-xs text-emerald-300">{String(r.estimatedImpact)}</p>

            {r.status === 'pending_approval' && permissions.canApproveRecovery && (
              <div className="mt-4 flex gap-2">
                <button
                  onClick={() => decide(String(r.id), true)}
                  className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                >
                  <Check className="h-3.5 w-3.5" /> Approve Change
                </button>
                <button
                  onClick={() => decide(String(r.id), false)}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                >
                  <X className="h-3.5 w-3.5" /> Reject
                </button>
              </div>
            )}
          </div>
        ))}
        {recs.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
            No optimization recommendations generated yet.
          </div>
        )}
      </div>
    </div>
  );
}
