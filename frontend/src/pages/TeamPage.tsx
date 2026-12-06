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
  const [applications, setApplications] = useState<Record<string, unknown>[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');

  // Invite form
  const [fullName, setFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<HumanRole, 'owner'>>('operator');
  const [inviteSystemIds, setInviteSystemIds] = useState<string[]>([]);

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
    const uApps = onSnapshot(
      query(collection(db, 'organizations', orgId, 'applications'), limit(50)),
      (s) => setApplications(s.docs.map((d) => ({ id: d.id, ...d.data() })))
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
    registerListener(uApps);
    registerListener(u3);
    return () => {
      u1();
      u2();
      uApps();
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

      const roleToAssign: Exclude<HumanRole, 'owner'> = isIndividual ? 'viewer' : inviteRole;

      await setDoc(doc(db, 'organizations', orgId, 'invitations', invId), {
        id: invId,
        orgId,
        orgName: activeWorkspace.org.name,
        fullName: fullName.trim(),
        email: emailNorm,
        role: roleToAssign,
        assignedApplicationIds: isIndividual ? [] : inviteSystemIds,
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
        details: {
          fullName: fullName.trim(),
          email: emailNorm,
          role: roleToAssign,
          assignedApplicationIds: isIndividual ? [] : inviteSystemIds,
        },
        createdAt: now.toISOString(),
      });

      setFullName('');
      setInviteEmail('');
      setInviteSystemIds([]);
      setMsg(
        isIndividual
          ? `Monitor access invitation sent to ${fullName.trim()} (${emailNorm}) as Viewer.`
          : `Invitation sent to ${fullName.trim()} (${emailNorm}) with role ${roleToAssign}.`
      );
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

  const toggleMemberSystem = async (
    memberUid: string,
    currentAssigned: string[],
    appId: string
  ) => {
    if (!activeWorkspace || !user || !db || !permissions.canManageMembers) return;
    const exists = currentAssigned.includes(appId);
    const nextAssigned = exists
      ? currentAssigned.filter((id) => id !== appId)
      : [...currentAssigned, appId];
    await updateDoc(doc(db, 'organizations', activeWorkspace.org.id, 'members', memberUid), {
      assignedApplicationIds: nextAssigned,
    });
    await setDoc(doc(collection(db, 'organizations', activeWorkspace.org.id, 'audit_logs')), {
      orgId: activeWorkspace.org.id,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'member.systems_updated',
      targetType: 'member',
      targetId: memberUid,
      details: { assignedApplicationIds: nextAssigned },
      createdAt: new Date().toISOString(),
    });
    setMsg(
      nextAssigned.length === 0
        ? 'Member granted access to all systems.'
        : `Updated member system access (${nextAssigned.length} system(s)).`
    );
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] pb-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#54799F]">
            Access & Governance
          </p>
          <h1 className="font-display text-2xl font-bold text-[#182230] sm:text-3xl">
            Members & Access Control
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            {activeWorkspace ? (
              <>
                <strong className="text-[#182230]">{activeWorkspace.org.name}</strong> •{' '}
                {isIndividual ? 'Individual Workspace' : 'Organization Workspace'} • Your Role:{' '}
                <span className="font-mono uppercase text-[#344B67]">{activeWorkspace.role}</span>
              </>
            ) : (
              'No active workspace selected.'
            )}
          </p>
        </div>
      </div>

      {msg && (
        <div className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 px-4 py-2.5 text-sm text-[#27845A]">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-4 py-2.5 text-sm text-[#C44747]">
          {err}
        </div>
      )}

      {permissions.canManageMembers && (
        <form
          onSubmit={handleInvite}
          className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-[#344B67]" />
            <div>
              <h2 className="font-display font-semibold text-[#182230]">
                {isIndividual ? 'Add Member to Monitor (Individual)' : 'Add Member & Assign Role (Organization)'}
              </h2>
              <p className="text-xs text-[#667085]">
                {isIndividual
                  ? 'Grant read-only monitoring access (Viewer) to another user for this individual workspace.'
                  : 'Invite a team member and assign their operational role (Admin, Manager, Operator, Staff, or Viewer).'}
              </p>
            </div>
          </div>
          <div className={`grid gap-3 ${isIndividual ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
            <div>
              <label className="block text-xs font-medium text-[#667085]">Full Name *</label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Alex Rivera"
                className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#667085]">Email Address *</label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="alex@company.com"
                className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
              />
            </div>
            {!isIndividual && (
              <div>
                <label className="block text-xs font-medium text-[#667085]">Assign Role</label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as Exclude<HumanRole, 'owner'>)}
                  className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
                >
                  <option value="admin">Admin</option>
                  <option value="manager">Manager</option>
                  <option value="operator">Operator</option>
                  <option value="staff">Staff</option>
                  <option value="viewer">Viewer (Monitor Only)</option>
                </select>
              </div>
            )}
          </div>
          {!isIndividual && applications.length > 0 && (
            <div className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#182230]">
                  Assigned Systems ({inviteSystemIds.length === 0 ? 'All systems' : `${inviteSystemIds.length} selected`})
                </span>
                {inviteSystemIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setInviteSystemIds([])}
                    className="text-[11px] font-medium text-[#344B67] hover:underline"
                  >
                    Reset to All Systems
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {applications.map((app) => {
                  const appId = String(app.applicationId || app.id);
                  const checked = inviteSystemIds.includes(appId);
                  return (
                    <label
                      key={appId}
                      className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs cursor-pointer ${
                        checked
                          ? 'border-[#344B67] bg-[#344B67]/10 text-[#182230]'
                          : 'border-[#E4E7EC] bg-white text-[#667085]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setInviteSystemIds((prev) =>
                            prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
                          )
                        }
                      />
                      <span>{String(app.displayName || appId)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[#344B67] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
          >
            {isIndividual ? 'Add Monitor Member' : 'Invite & Assign Role'}
          </button>
        </form>
      )}

      {/* Active Members */}
      <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#54799F]" />
            <h2 className="font-display font-semibold text-[#182230]">
              {isIndividual ? `Workspace & Monitor Members (${members.length})` : `Organization Members (${members.length})`}
            </h2>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#667085]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter members..."
              className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] pl-8 pr-3 py-1 text-xs text-[#182230]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E4E7EC] text-xs uppercase text-[#667085]">
              <tr>
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Email</th>
                <th className="py-2 pr-4">Role</th>
                {!isIndividual && <th className="py-2 pr-4">Assigned Systems</th>}
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC]">
              {filteredMembers.map((m) => {
                const mUid = String(m.uid || m.id);
                const isWorkspaceOwner = mUid === activeWorkspace?.org.ownerUid;
                const mRole = String(m.role || 'viewer');
                const assignedList = Array.isArray(m.assignedApplicationIds)
                  ? m.assignedApplicationIds.map(String)
                  : [];
                return (
                  <tr key={mUid}>
                    <td className="py-2.5 pr-4 font-medium text-[#182230]">
                      {String(m.displayName || 'Member')}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#667085]">{String(m.email || '')}</td>
                    <td className="py-2.5 pr-4">
                      {permissions.canManageMembers && !isWorkspaceOwner && !isIndividual ? (
                        <select
                          value={mRole}
                          onChange={(e) =>
                            changeMemberRole(mUid, e.target.value as HumanRole)
                          }
                          className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-1 text-xs text-[#182230]"
                        >
                          <option value="admin">admin</option>
                          <option value="manager">manager</option>
                          <option value="operator">operator</option>
                          <option value="staff">staff</option>
                          <option value="viewer">viewer</option>
                        </select>
                      ) : (
                        <span className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-xs uppercase text-[#344B67]">
                          {mRole}
                        </span>
                      )}
                    </td>
                    {!isIndividual && (
                      <td className="py-2.5 pr-4">
                        {isWorkspaceOwner || mRole === 'owner' || mRole === 'admin' ? (
                          <span className="font-mono text-[11px] text-[#667085]">All systems</span>
                        ) : permissions.canManageMembers && applications.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {applications.map((app) => {
                              const appId = String(app.applicationId || app.id);
                              const active = assignedList.includes(appId);
                              return (
                                <button
                                  key={appId}
                                  type="button"
                                  onClick={() => toggleMemberSystem(mUid, assignedList, appId)}
                                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                                    active
                                      ? 'border-[#344B67] bg-[#344B67] text-white'
                                      : 'border-[#E4E7EC] bg-[#F9FAFB] text-[#667085] hover:text-[#182230]'
                                  }`}
                                >
                                  {String(app.displayName || appId)}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="font-mono text-[11px] text-[#667085]">
                            {assignedList.length > 0 ? assignedList.join(', ') : 'All systems'}
                          </span>
                        )}
                      </td>
                    )}
                    <td className="py-2.5">
                      {permissions.canManageMembers && !isWorkspaceOwner && (
                        <button
                          type="button"
                          onClick={() => removeMember(mUid)}
                          className="inline-flex items-center gap-1 rounded border border-[#C44747]/30 px-2 py-1 text-xs text-[#C44747] hover:bg-[#C44747]/10"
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
      {invitations.length > 0 && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
          <h2 className="font-display font-semibold text-[#182230]">
            Pending &amp; Past Invitations ({invitations.length})
          </h2>
          <div className="space-y-2 text-sm">
            {invitations.map((inv) => (
              <div
                key={String(inv.id)}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2"
              >
                <div>
                  <p className="font-medium text-[#182230]">
                    {String(inv.fullName || inv.email)} ({String(inv.email)})
                  </p>
                  <p className="font-mono text-xs text-[#667085]">
                    Role: {String(inv.role)} • Status: {String(inv.status)}
                  </p>
                </div>
                {permissions.canManageMembers && inv.status === 'pending' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => resendInvitation(String(inv.id))}
                      className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2 py-1 text-xs text-[#182230] hover:bg-[#F5F7FA]"
                    >
                      <RefreshCw className="h-3 w-3" /> Resend
                    </button>
                    <button
                      type="button"
                      onClick={() => cancelInvitation(String(inv.id))}
                      className="rounded border border-[#C44747]/30 px-2 py-1 text-xs text-[#C44747] hover:bg-[#C44747]/10"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Team Workspace */}
      <form
        onSubmit={handleCreateTeam}
        className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3"
      >
        <h2 className="font-display font-semibold text-[#182230]">Create New Organization Workspace</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            required
            value={newTeamName}
            onChange={(e) => setNewTeamName(e.target.value)}
            placeholder="Team Workspace Name *"
            className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
          />
          <input
            value={newTeamOrg}
            onChange={(e) => setNewTeamOrg(e.target.value)}
            placeholder="Organization Name (optional)"
            className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
          />
          <input
            value={newTeamDesc}
            onChange={(e) => setNewTeamDesc(e.target.value)}
            placeholder="Description (optional)"
            className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-4 py-2 text-sm font-medium text-[#182230] hover:bg-[#E4E7EC]/60"
        >
          <Plus className="h-4 w-4" /> Create Organization Workspace
        </button>
      </form>

      {permissions.canViewAuditLogs && auditLogs.length > 0 && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2">
          <h2 className="font-display font-semibold text-[#182230]">Workspace Audit History</h2>
          {auditLogs.slice(0, 8).map((l) => (
            <div key={String(l.id)} className="flex justify-between text-xs text-[#667085]">
              <span className="font-mono text-[#344B67]">{String(l.action)}</span>
              <span className="font-mono">{String(l.createdAt || '')}</span>
            </div>
          ))}
        </div>
      )}

      {isOwner && !isIndividual && activeWorkspace && (
        <div className="rounded-lg border border-[#C44747]/30 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#C44747]">
            <ShieldAlert className="h-4 w-4" />
            <h2 className="font-display font-semibold">Danger Zone: Delete Organization Workspace</h2>
          </div>
          <p className="text-xs text-[#667085]">
            Type <strong>{activeWorkspace.org.name}</strong> to permanently delete this workspace.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder={activeWorkspace.org.name}
              className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-1.5 text-sm text-[#182230]"
            />
            <button
              type="button"
              onClick={handleDeleteWorkspace}
              className="rounded-md bg-[#C44747] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#a93b3b]"
            >
              Delete Workspace
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
