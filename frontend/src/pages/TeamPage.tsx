import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Users, Plus, Mail, Trash2, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import type { HumanRole } from '../types/tenant';

export function TeamPage() {
  const { user } = useAuth();
  const {
    activeWorkspace,
    permissions,
    createOrganization,
    deleteWorkspace,
    registerListener,
  } = useTenant();

  const [members, setMembers] = useState<Record<string, unknown>[]>([]);
  const [invitations, setInvitations] = useState<Record<string, unknown>[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');

  // Invite form
  const [fullName, setFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<HumanRole, 'owner'>>('operator');

  // Create team form
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamOrg, setNewTeamOrg] = useState('');
  const [newTeamDesc, setNewTeamDesc] = useState('');

  // Safe delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const isIndividual = activeWorkspace?.org.type === 'individual';
  const isOwner = activeWorkspace?.org.ownerUid === user?.uid;

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'members')), (s) =>
      setMembers(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(query(collection(db, 'organizations', orgId, 'invitations')), (s) =>
      setInvitations(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = permissions.canViewAuditLogs
      ? onSnapshot(
          query(
            collection(db, 'organizations', orgId, 'audit_logs'),
            orderBy('createdAt', 'desc'),
            limit(20)
          ),
          (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...d.data() })))
        )
      : () => {};

    registerListener(u1);
    registerListener(u2);
    registerListener(u3);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [activeWorkspace, permissions.canViewAuditLogs, registerListener]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !user || !db || !permissions.canManageMembers) return;
    setMsg(null);
    setErr(null);
    setBusy(true);
    try {
      const orgId = activeWorkspace.org.id;
      const invId = `inv_${Date.now()}`;
      const now = new Date();
      const emailNorm = inviteEmail.trim().toLowerCase();

      await setDoc(doc(db, 'organizations', orgId, 'invitations', invId), {
        id: invId,
        orgId,
        orgName: activeWorkspace.org.name,
        fullName: fullName.trim(),
        email: emailNorm,
        role: inviteRole,
        status: 'pending',
        invitedByUid: user.uid,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 7 * 86400 * 1000).toISOString(),
      });

      await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
        orgId,
        actorUid: user.uid,
        actorRole: activeWorkspace.role,
        action: 'member.invited',
        targetType: 'invitation',
        targetId: invId,
        details: { fullName: fullName.trim(), email: emailNorm, role: inviteRole },
        createdAt: now.toISOString(),
      });

      setFullName('');
      setInviteEmail('');
      setMsg(`Invitation created for ${fullName.trim()} (${emailNorm}). They can accept it after signing in.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to send invitation.');
    } finally {
      setBusy(false);
    }
  };

  const resendInvitation = async (invId: string) => {
    if (!activeWorkspace || !db) return;
    const now = new Date();
    await updateDoc(doc(db, 'organizations', activeWorkspace.org.id, 'invitations', invId), {
      resentAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 7 * 86400 * 1000).toISOString(),
    });
    setMsg('Invitation expiry refreshed.');
  };

  const cancelInvitation = async (invId: string) => {
    if (!activeWorkspace || !db) return;
    await updateDoc(doc(db, 'organizations', activeWorkspace.org.id, 'invitations', invId), {
      status: 'cancelled',
    });
    setMsg('Invitation cancelled.');
  };

  const changeMemberRole = async (memberUid: string, nextRole: HumanRole) => {
    if (!activeWorkspace || !user || !db || !permissions.canManageMembers) return;
    if (memberUid === activeWorkspace.org.ownerUid) {
      setErr('Workspace owner role cannot be downgraded here.');
      return;
    }
    await updateDoc(doc(db, 'organizations', activeWorkspace.org.id, 'members', memberUid), {
      role: nextRole,
    });
    await setDoc(doc(collection(db, 'organizations', activeWorkspace.org.id, 'audit_logs')), {
      orgId: activeWorkspace.org.id,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'member.role_changed',
      targetType: 'member',
      targetId: memberUid,
      details: { nextRole },
      createdAt: new Date().toISOString(),
    });
    setMsg(`Member role updated to ${nextRole}.`);
  };

  const removeMember = async (memberUid: string) => {
    if (!activeWorkspace || !user || !db || !permissions.canManageMembers) return;
    if (memberUid === activeWorkspace.org.ownerUid) {
      setErr('Cannot remove the workspace owner.');
      return;
    }
    await deleteDoc(doc(db, 'organizations', activeWorkspace.org.id, 'members', memberUid));
    await setDoc(doc(collection(db, 'organizations', activeWorkspace.org.id, 'audit_logs')), {
      orgId: activeWorkspace.org.id,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'member.removed',
      targetType: 'member',
      targetId: memberUid,
      details: {},
      createdAt: new Date().toISOString(),
    });
    setMsg('Member removed from workspace.');
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    setErr(null);
    setBusy(true);
    try {
      await createOrganization({
        name: newTeamName.trim(),
        organizationName: newTeamOrg.trim(),
        description: newTeamDesc.trim(),
      });
      setNewTeamName('');
      setNewTeamOrg('');
      setNewTeamDesc('');
      setMsg('Team workspace created and activated.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create team workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (!activeWorkspace || !isOwner) return;
    if (deleteConfirm !== activeWorkspace.org.name) {
      setErr('Type the exact workspace name to confirm deletion.');
      return;
    }
    await deleteWorkspace(activeWorkspace.org.id);
    setDeleteConfirm('');
    setMsg('Workspace deleted.');
  };

  const filteredMembers = members.filter((m) =>
    `${m.displayName || ''} ${m.email || ''} ${m.role || ''}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Workspace & Team</h1>
          <p className="text-sm text-slate-400">
            {activeWorkspace ? (
              <>
                <strong>{activeWorkspace.org.name}</strong> •{' '}
                {isIndividual ? 'Individual Workspace' : 'Team Workspace'} • Your Role:{' '}
                <span className="uppercase">{activeWorkspace.role}</span>
              </>
            ) : (
              'No active workspace selected.'
            )}
          </p>
        </div>
      </div>

      {msg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-300">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300">
          {err}
        </div>
      )}

      {isIndividual ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-2">
          <h2 className="font-semibold">Personal Individual Workspace</h2>
          <p className="text-sm text-slate-400">
            This workspace is bound exclusively to your Firebase UID. Team-member invitations are
            hidden here. To collaborate with others, create a Team Workspace below.
          </p>
        </div>
      ) : (
        <>
          {permissions.canManageMembers && (
            <form
              onSubmit={handleInvite}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-cyan-400" />
                <h2 className="font-semibold">Add & Invite Team Member</h2>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-slate-400">Full Name *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="alex@company.com"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400">Role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as Exclude<HumanRole, 'owner'>)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="admin">Admin</option>
                    <option value="manager">Manager</option>
                    <option value="operator">Operator</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                Send Invitation
              </button>
            </form>
          )}

          {/* Active Members */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-cyan-400" />
                <h2 className="font-semibold">Team Members ({members.length})</h2>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter members..."
                  className="rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-3 py-1 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredMembers.map((m) => {
                    const mUid = String(m.uid || m.id);
                    const isWorkspaceOwner = mUid === activeWorkspace?.org.ownerUid;
                    return (
                      <tr key={mUid}>
                        <td className="py-2.5 pr-4 font-medium">
                          {String(m.displayName || 'Member')}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-400">{String(m.email || '')}</td>
                        <td className="py-2.5 pr-4">
                          {permissions.canManageMembers && !isWorkspaceOwner ? (
                            <select
                              value={String(m.role)}
                              onChange={(e) =>
                                changeMemberRole(mUid, e.target.value as HumanRole)
                              }
                              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                            >
                              <option value="admin">admin</option>
                              <option value="manager">manager</option>
                              <option value="operator">operator</option>
                              <option value="staff">staff</option>
                              <option value="viewer">viewer</option>
                            </select>
                          ) : (
                            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase">
                              {String(m.role)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5">
                          {permissions.canManageMembers && !isWorkspaceOwner && (
                            <button
                              type="button"
                              onClick={() => removeMember(mUid)}
                              className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3 w-3" /> Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Invitations */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-3">
            <h2 className="font-semibold">Invitations ({invitations.length})</h2>
            <div className="space-y-2 text-sm">
              {invitations.map((inv) => (
                <div
                  key={String(inv.id)}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950 px-3 py-2"
                >
                  <div>
                    <p className="font-medium">
                      {String(inv.fullName || inv.email)} ({String(inv.email)})
                    </p>
                    <p className="text-xs text-slate-400">
                      Role: {String(inv.role)} • Status: {String(inv.status)}
                    </p>
                  </div>
                  {permissions.canManageMembers && inv.status === 'pending' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => resendInvitation(String(inv.id))}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                      >
                        <RefreshCw className="h-3 w-3" /> Resend
                      </button>
                      <button
                        type="button"
                        onClick={() => cancelInvitation(String(inv.id))}
                        className="rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {invitations.length === 0 && (
                <p className="text-xs text-slate-400">No invitations sent yet.</p>
              )}
            </div>
          </div>
        </>
      )}

      {/* Create Team Workspace */}
      <form
        onSubmit={handleCreateTeam}
        className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 space-y-3"
      >
        <h2 className="font-semibold">Create New Team Workspace</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            required
            value={newTeamName}
            onChange={(e) => setNewTeamName(e.target.value)}
            placeholder="Team Workspace Name *"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
          <input
            value={newTeamOrg}
            onChange={(e) => setNewTeamOrg(e.target.value)}
            placeholder="Organization Name (optional)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
          <input
            value={newTeamDesc}
            onChange={(e) => setNewTeamDesc(e.target.value)}
            placeholder="Description (optional)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> Create Team Workspace
        </button>
      </form>

      {permissions.canViewAuditLogs && auditLogs.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 space-y-2">
          <h2 className="font-semibold">Workspace Audit History</h2>
          {auditLogs.slice(0, 8).map((l) => (
            <div key={String(l.id)} className="flex justify-between text-xs text-slate-400">
              <span className="font-mono text-cyan-300">{String(l.action)}</span>
              <span>{String(l.createdAt || '')}</span>
            </div>
          ))}
        </div>
      )}

      {isOwner && !isIndividual && activeWorkspace && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 space-y-3">
          <div className="flex items-center gap-2 text-rose-300">
            <ShieldAlert className="h-4 w-4" />
            <h2 className="font-semibold">Danger Zone: Delete Team Workspace</h2>
          </div>
          <p className="text-xs text-slate-400">
            Type <strong>{activeWorkspace.org.name}</strong> to permanently delete this workspace.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder={activeWorkspace.org.name}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={handleDeleteWorkspace}
              className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-rose-500"
            >
              Delete Workspace
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
