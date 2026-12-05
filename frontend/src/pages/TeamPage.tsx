import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, setDoc } from 'firebase/firestore';
import { Users, Plus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import type { HumanRole } from '../types/tenant';

export function TeamPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, createOrganization, registerListener } = useTenant();
  const [members, setMembers] = useState<Record<string, unknown>[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<HumanRole, 'owner'>>('staff');
  const [newOrgName, setNewOrgName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', activeWorkspace.org.id, 'members')),
      (s) => setMembers(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !user || !db || !permissions.canManageMembers) return;
    const orgId = activeWorkspace.org.id;
    const invId = `inv_${Date.now()}`;
    const now = new Date();

    await setDoc(doc(db, 'organizations', orgId, 'invitations', invId), {
      id: invId,
      orgId,
      email: inviteEmail.trim().toLowerCase(),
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
      details: { email: inviteEmail.trim().toLowerCase(), role: inviteRole },
      createdAt: now.toISOString(),
    });

    setInviteEmail('');
    setMsg(`Invitation sent to ${inviteEmail}.`);
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    await createOrganization(newOrgName.trim());
    setNewOrgName('');
    setMsg('New organization created and activated.');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Workspace & Team</h1>
        <p className="text-sm text-slate-400">
          Active: {activeWorkspace?.org.name} ({activeWorkspace?.org.type} • Role:{' '}
          {activeWorkspace?.role})
        </p>
      </div>

      {msg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm text-cyan-200">
          {msg}
        </div>
      )}

      {permissions.canManageMembers && (
        <form
          onSubmit={handleInvite}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
        >
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-slate-400">Invite Team Member Email</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="engineer@company.com"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400">Role</label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as Exclude<HumanRole, 'owner'>)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="staff">Staff</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950"
          >
            Send Invitation
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Users className="h-4 w-4 text-cyan-400" />
          <h2 className="font-semibold">Workspace Members</h2>
        </div>
        <div className="space-y-2 text-sm">
          {members.map((m) => (
            <div
              key={String(m.id)}
              className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2"
            >
              <span>
                {String(m.displayName || m.email)} ({String(m.email)})
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase">
                {String(m.role)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleCreateOrg}
        className="flex items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-5"
      >
        <div className="flex-1">
          <label className="block text-xs text-slate-400">Create Additional Organization</label>
          <input
            value={newOrgName}
            onChange={(e) => setNewOrgName(e.target.value)}
            placeholder="New Organization Name"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> Create Org
        </button>
      </form>
    </div>
  );
}
