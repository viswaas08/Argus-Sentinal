import React, { useState } from 'react';
import { Check, Mail, User, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';

export function ProfilePage() {
  const { user, profile, updateUserProfile, signOut } = useAuth();
  const { workspaces, pendingInvitations, acceptInvitation, declineInvitation, switchWorkspace } =
    useTenant();

  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setSaving(true);
    try {
      await updateUserProfile(displayName);
      setMsg('Profile updated. Your Firebase UID and workspace ownership remain preserved.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Account & Profile</h1>
        <p className="text-sm text-slate-400">
          Manage your identity, workspace memberships, and pending team invitations.
        </p>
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

      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4"
      >
        <div className="flex items-center gap-3">
          <User className="h-5 w-5 text-cyan-400" />
          <h2 className="font-semibold">User Identity</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-slate-400">Display Name</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400">Email (Firebase Auth)</label>
            <input
              disabled
              value={user?.email || ''}
              className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-sm text-slate-400"
            />
          </div>
        </div>

        <p className="font-mono text-[11px] text-slate-500">Firebase UID: {user?.uid}</p>

        <div className="flex items-center justify-between pt-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
          >
            Sign Out
          </button>
        </div>
      </form>

      {pendingInvitations.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-300">
            <Mail className="h-4 w-4" />
            <h2 className="font-semibold">Pending Team Invitations</h2>
          </div>
          {pendingInvitations.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-sm"
            >
              <div>
                <p className="font-medium">
                  {inv.orgName || inv.orgId} — Role: <span className="uppercase">{inv.role}</span>
                </p>
                <p className="text-xs text-slate-400">
                  Invited as {inv.fullName} ({inv.email})
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => acceptInvitation(inv)}
                  className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                >
                  <Check className="h-3.5 w-3.5" /> Accept
                </button>
                <button
                  type="button"
                  onClick={() => declineInvitation(inv)}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                >
                  <X className="h-3.5 w-3.5" /> Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 space-y-3">
        <h2 className="font-semibold">Workspace Memberships</h2>
        <div className="space-y-2 text-sm">
          {workspaces.map((w) => (
            <div
              key={w.org.id}
              className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2"
            >
              <div>
                <p className="font-medium">{w.org.name}</p>
                <p className="text-xs text-slate-400">
                  {w.org.type === 'individual' ? 'Individual Workspace' : 'Team Workspace'} • Role:{' '}
                  {w.role}
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchWorkspace(w.org.id)}
                className="rounded border border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-800"
              >
                Switch
              </button>
            </div>
          ))}
          {workspaces.length === 0 && (
            <p className="text-xs text-slate-400">No active workspace memberships yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
