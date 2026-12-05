import React, { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  Shield,
  LayoutDashboard,
  Server,
  Bot,
  AlertTriangle,
  Cpu,
  CheckCircle2,
  Coins,
  Users,
  Plug,
  LogOut,
  Terminal,
  Plus,
  Menu,
  X,
  UserCircle,
  Loader2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import type { WorkspaceType } from '../types/tenant';

const navItems = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard },
  { to: '/app/monitoring', label: 'Host Monitoring', icon: Server },
  { to: '/app/agents', label: 'Agents', icon: Cpu },
  { to: '/app/integrations', label: 'Integrations', icon: Plug },
  { to: '/app/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/app/ai-ops', label: 'AI Operations', icon: Bot },
  { to: '/app/assistant', label: 'AI Assistant', icon: Bot },
  { to: '/app/ai-settings', label: 'AI Settings', icon: Terminal },
  { to: '/app/recovery', label: 'Recovery Center', icon: CheckCircle2 },
  { to: '/app/finops', label: 'Cost Optimization', icon: Coins },
  { to: '/app/team', label: 'Workspace & Team', icon: Users },
];

export function WorkspaceLayout() {
  const { user, profile, isPlatformAdmin, signOut } = useAuth();
  const {
    workspaces,
    activeWorkspace,
    pendingInvitations,
    loading,
    error,
    switchWorkspace,
    ensurePersonalWorkspace,
    createOrganization,
  } = useTenant();
  const location = useLocation();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createType, setCreateType] = useState<WorkspaceType>('organization');
  const [teamName, setTeamName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const initials = (profile?.displayName || user?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      if (createType === 'individual') {
        await ensurePersonalWorkspace();
      } else {
        if (!teamName.trim()) {
          throw new Error('Team workspace name is required.');
        }
        await createOrganization({
          name: teamName.trim(),
          organizationName: orgName.trim(),
          description: teamDesc.trim(),
        });
      }
      setTeamName('');
      setOrgName('');
      setTeamDesc('');
      setShowCreateModal(false);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create workspace.');
    } finally {
      setCreating(false);
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <Shield className="h-6 w-6 text-cyan-400" />
          <span className="font-bold tracking-tight">Argus Sentinel</span>
        </div>
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 md:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="border-b border-slate-800 p-4 space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor="workspace-selector"
            className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
          >
            Workspace
          </label>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
          >
            <Plus className="h-3 w-3" /> New
          </button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading workspaces...
          </div>
        ) : workspaces.length === 0 ? (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="w-full rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-left text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            + Create Personal or Team Workspace
          </button>
        ) : (
          <select
            id="workspace-selector"
            value={activeWorkspace?.org.id || ''}
            onChange={(e) => switchWorkspace(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {workspaces.map((w) => (
              <option key={w.org.id} value={w.org.id}>
                {w.org.name} — {w.org.type === 'individual' ? 'Individual' : 'Team'} ({w.role})
              </option>
            ))}
          </select>
        )}

        {error && <p className="text-[11px] text-rose-400">{error}</p>}

        {pendingInvitations.length > 0 && (
          <Link
            to="/app/profile"
            onClick={() => setMobileOpen(false)}
            className="block rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300 hover:bg-amber-500/20"
          >
            {pendingInvitations.length} pending team invitation(s)
          </Link>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                active
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}

        {isPlatformAdmin && (
          <Link
            to="/developer-admin"
            onClick={() => setMobileOpen(false)}
            className="mt-4 flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-300 hover:bg-amber-500/20"
          >
            <Terminal className="h-4 w-4 shrink-0" />
            Developer Console
          </Link>
        )}
      </nav>

      <div className="border-t border-slate-800 p-4">
        <Link
          to="/app/profile"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-slate-800/70"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-xs font-bold text-cyan-300">
            {initials || <UserCircle className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-slate-100">
              {profile?.displayName || 'Operator'}
            </p>
            <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => signOut()}
          className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-800 bg-slate-900/50 md:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 border-r border-slate-800 bg-slate-900">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        {/* Mobile Top Bar */}
        <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/60 px-4 py-3 md:hidden">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="text-sm font-bold">
            {activeWorkspace?.org.name || 'Argus Sentinel'}
          </span>
          <Link to="/app/profile" className="text-xs text-cyan-400">
            Profile
          </Link>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>

      {/* Create Workspace Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ws-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 id="create-ws-title" className="text-lg font-bold">
                Create Workspace
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowCreateModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWorkspace} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400">Workspace Type</label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateType('individual')}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                      createType === 'individual'
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                        : 'border-slate-700 bg-slate-950 text-slate-400'
                    }`}
                  >
                    Individual
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateType('organization')}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                      createType === 'organization'
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                        : 'border-slate-700 bg-slate-950 text-slate-400'
                    }`}
                  >
                    Team
                  </button>
                </div>
              </div>

              {createType === 'individual' ? (
                <p className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
                  Creates or retrieves your personal workspace bound to your Firebase UID. No team
                  members required.
                </p>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-400">
                      Team Workspace Name *
                    </label>
                    <input
                      required
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder="Production Ops Team"
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400">
                      Organization Name (optional)
                    </label>
                    <input
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="Acme Corp"
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-400">
                      Description (optional)
                    </label>
                    <input
                      value={teamDesc}
                      onChange={(e) => setTeamDesc(e.target.value)}
                      placeholder="Primary infrastructure monitoring workspace"
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </>
              )}

              {createError && (
                <p className="rounded bg-rose-500/10 p-2 text-xs text-rose-300">{createError}</p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {creating ? 'Creating...' : 'Create Workspace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
