import { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { AlertTriangle, Check, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

export function IncidentsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [plans, setPlans] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'incidents'),
        orderBy('priorityScore', 'desc'),
        limit(50)
      ),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recovery_plans'), limit(50)),
      (s) => setPlans(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    registerListener(u1);
    registerListener(u2);
    return () => {
      u1();
      u2();
    };
  }, [activeWorkspace, registerListener]);

  const handleDecision = async (plan: Record<string, unknown>, approve: boolean) => {
    if (!activeWorkspace || !user || !db || !permissions.canApproveRecovery) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    const planId = String(plan.id);

    await updateDoc(doc(db, 'organizations', orgId, 'recovery_plans', planId), {
      status: approve ? 'approved' : 'rejected',
      decidedByUid: user.uid,
      decidedAt: now,
    });

    if (approve) {
      const cmdId = `cmd_${Date.now()}`;
      await setDoc(doc(db, 'organizations', orgId, 'remote_commands', cmdId), {
        commandId: cmdId,
        orgId,
        agentId: plan.agentId,
        planId,
        action: plan.action,
        target: plan.target,
        status: 'approved',
        approvedByUid: user.uid,
        approvedAt: now,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      });
    }

    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: approve ? 'recovery.approved' : 'recovery.rejected',
      targetType: 'recovery_plan',
      targetId: planId,
      details: { action: plan.action, target: plan.target },
      createdAt: now,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Incident Command Center</h1>
        <p className="text-sm text-slate-400">
          Deterministic priority scoring (P = 0.40S + 0.35B + 0.25U), evidence, AI root-cause
          explanation, and human-gated recovery approvals.
        </p>
      </div>

      <div className="space-y-4">
        {incidents.map((inc) => {
          const plan = plans.find((p) => p.incidentId === inc.id);
          return (
            <div key={String(inc.id)} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                  <span className="rounded bg-rose-500/20 px-2 py-0.5 text-xs font-bold text-rose-300">
                    {String(inc.priorityBand || 'P3')} ({String(inc.priorityScore || '—')})
                  </span>
                  <h2 className="font-semibold">
                    {String(inc.anomalyType)} on {String(inc.target)}
                  </h2>
                </div>
                <span className="text-xs text-slate-400">{String(inc.status || 'open')}</span>
              </div>

              <p className="mt-2 text-xs text-slate-300">
                {String(inc.rootCauseSummary || inc.priorityReason || 'Investigating evidence...')}
              </p>

              {plan && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                  <div>
                    <span className="font-semibold text-cyan-300">
                      Proposed: {String(plan.action)}({String(plan.target)})
                    </span>
                    <p className="text-slate-400">
                      Status: {String(plan.status)} • Risk: {String(plan.risk)}
                    </p>
                  </div>
                  {plan.status === 'pending_approval' && permissions.canApproveRecovery && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleDecision(plan, true)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        onClick={() => handleDecision(plan, false)}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-3 py-1.5 text-rose-300 hover:bg-rose-500/10"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  )}
                  {plan.status === 'pending_approval' && !permissions.canApproveRecovery && (
                    <span className="text-amber-300">
                      Approval requires Admin, Manager, or Owner role
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {incidents.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
            No active incidents in this workspace.
          </div>
        )}
      </div>
    </div>
  );
}
