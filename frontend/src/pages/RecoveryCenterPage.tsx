import { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

export function RecoveryCenterPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [commands, setCommands] = useState<Record<string, unknown>[]>([]);
  const [verifications, setVerifications] = useState<Record<string, unknown>[]>([]);
  const [history, setHistory] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'remote_commands'), limit(50)),
      (s) => setCommands(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'verification_results'), limit(50)),
      (s) => setVerifications(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'recovery_history'),
        orderBy('completedAt', 'desc'),
        limit(50)
      ),
      (s) => setHistory(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    registerListener(u1);
    registerListener(u2);
    registerListener(u3);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [activeWorkspace, registerListener]);

  const cancelCommand = async (cmdId: string) => {
    if (!activeWorkspace || !user || !db || !permissions.canApproveRecovery) return;
    const orgId = activeWorkspace.org.id;
    await updateDoc(doc(db, 'organizations', orgId, 'remote_commands', cmdId), {
      status: 'cancelled',
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'command.cancelled',
      targetType: 'remote_command',
      targetId: cmdId,
      details: {},
      createdAt: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Recovery Center</h1>
        <p className="text-sm text-slate-400">
          Approved commands, execution state, independent verification outcomes, and immutable
          recovery history.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Clock className="h-4 w-4 text-amber-400" /> Active / Approved Commands
          </div>
          <p className="mt-2 text-2xl font-bold">
            {commands.filter((c) => ['approved', 'executing'].includes(String(c.status))).length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="h-4 w-4 text-cyan-400" /> Verifications Recorded
          </div>
          <p className="mt-2 text-2xl font-bold">{verifications.length}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Recovery History Entries
          </div>
          <p className="mt-2 text-2xl font-bold">{history.length}</p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Command</th>
              <th className="px-4 py-3">Target</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Approved By</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {commands.map((c) => (
              <tr key={String(c.id)}>
                <td className="px-4 py-3 font-mono text-xs">{String(c.action)}</td>
                <td className="px-4 py-3">{String(c.target)}</td>
                <td className="px-4 py-3">{String(c.status)}</td>
                <td className="px-4 py-3 font-mono text-xs">{String(c.approvedByUid || '—')}</td>
                <td className="px-4 py-3">
                  {c.status === 'approved' && permissions.canApproveRecovery && (
                    <button
                      onClick={() => cancelCommand(String(c.id))}
                      className="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {commands.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  No recovery commands issued yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
