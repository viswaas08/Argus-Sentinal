import React, { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Activity,
  AlertTriangle,
  Globe,
  Server,
  FileSearch,
  Settings,
  LogOut,
  Plus,
  Menu,
  X,
  UserCircle,
  Loader2,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { ArgusLogo } from './ui/ArgusLogo';
import type { WorkspaceType } from '../types/tenant';

const navGroups = [
  {
    label: 'Workspace',
    items: [
      { to: '/app', label: 'Overview', icon: LayoutDashboard },
      { to: '/app/fleet', label: 'Infrastructure Fleet', icon: Server },
      { to: '/app/applications', label: 'Applications', icon: Globe },
      { to: '/app/monitoring', label: 'Live Monitoring', icon: Activity },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/app/incidents', label: 'Incidents & Recovery', icon: AlertTriangle },
      { to: '/app/diagnostics', label: 'Logs & Diagnostics', icon: FileSearch },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/app/team', label: 'Members & Access', icon: Users },
      { to: '/app/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function WorkspaceLayout() {
  const { user, profile, isPlatformAdmin, signOut } = useAuth();
  const {
    workspaces,
    activeWorkspace,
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

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      if (createType === 'individual') {
        await ensurePersonalWorkspace();
      } else {
        await createOrganization({
          name: teamName.trim(),
          organizationName: orgName.trim() || undefined,
          description: teamDesc.trim() || undefined,
        });
      }
      setShowCreateModal(false);
      setTeamName('');
      setOrgName('');
      setTeamDesc('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create workspace');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#0F1115] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[#262B36] bg-[#161920] lg:flex">
        <div className="flex items-center gap-2.5 border-b border-[#262B36] px-5 py-4">
          <ArgusLogo className="h-8 w-8" />
          <div>
            <span className="text-sm font-bold tracking-tight text-slate-100">Argus Sentinel</span>
            <p className="text-[11px] font-medium text-[#F97316]">Fleet Control Plane</p>
          </div>
        </div>

        {/* Workspace Switcher */}
        <div className="border-b border-[#262B36] p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <span>Workspace</span>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[#F97316] hover:bg-orange-500/10"
            >
              <Plus className="h-3 w-3" /> New
            </button>
          </div>
          {loading ? (
            <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading...
            </div>
          ) : workspaces.length > 0 ? (
            <select
              aria-label="Active workspace"
              value={activeWorkspace?.org.id || ''}
              onChange={(e) => switchWorkspace(e.target.value)}
              className="mt-2 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:border-[#F97316] focus:outline-none"
            >
              {workspaces.map((ws) => (
                <option key={ws.org.id} value={ws.org.id}>
                  {ws.org.name} ({ws.role})
                </option>
              ))}
            </select>
          ) : (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="mt-2 w-full rounded-md bg-[#F97316] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#EA580C]"
            >
              Create Workspace
            </button>
          )}
          {error && <p className="mt-1.5 text-[11px] text-rose-400">{error}</p>}
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {navGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {group.label}
              </p>
              <div className="mt-1.5 space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.to === '/app'
                      ? location.pathname === '/app'
                      : location.pathname.startsWith(item.to);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-orange-500/15 text-[#F97316]'
                          : 'text-slate-300 hover:bg-[#1E222B] hover:text-slate-100'
                      }`}
                    >
                      <Icon className={`h-4 w-4 ${active ? 'text-[#F97316]' : 'text-slate-400'}`} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className="border-t border-[#262B36] p-4">
          <div className="flex items-center gap-2.5">
            <UserCircle className="h-7 w-7 text-slate-400" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-slate-100">
                {profile?.displayName || user?.email || 'Operator'}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {activeWorkspace ? activeWorkspace.role : 'No workspace'}
              </p>
            </div>
            <button
              type="button"
              title="Sign out"
              onClick={() => signOut()}
              className="rounded p-1.5 text-slate-400 hover:bg-[#1E222B] hover:text-slate-100"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          {isPlatformAdmin && (
            <Link
              to="/developer-admin"
              className="mt-2 block text-center text-[11px] font-medium text-[#F97316] hover:underline"
            >
              Developer Admin Console
            </Link>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[#262B36] bg-[#161920] px-4 py-3 lg:hidden">
          <div className="flex items-center gap-2">
            <ArgusLogo className="h-7 w-7" />
            <span className="text-sm font-bold text-slate-100">Argus Sentinel</span>
          </div>
          <button
            type="button"
            aria-label="Toggle menu"
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-md p-2 text-slate-300 hover:bg-[#1E222B]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </header>

        {mobileOpen && (
          <nav className="border-b border-[#262B36] bg-[#161920] px-4 py-3 lg:hidden">
            <div className="grid grid-cols-2 gap-1.5">
              {navGroups.flatMap((g) => g.items).map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-slate-300 hover:bg-[#1E222B]"
                  >
                    <Icon className="h-4 w-4 text-[#F97316]" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        <main className="flex-1 p-5 sm:p-8">
          <Outlet />
        </main>
      </div>

      {/* Create Workspace Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ws-title"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="create-ws-title" className="text-lg font-bold text-[#263238]">
                Create Workspace
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowCreateModal(false)}
                className="rounded p-1 text-[#717171] hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWorkspace} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#717171]">Workspace Type</label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateType('individual')}
                    className={`rounded-md border px-3 py-2 text-sm font-medium ${
                      createType === 'individual'
                        ? 'border-[#4CAF4F] bg-[#E8F5E9] text-[#2E7D32]'
                        : 'border-[#E5E7EB] bg-[#F5F7FA] text-[#717171]'
                    }`}
                  >
                    Individual
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateType('organization')}
                    className={`rounded-md border px-3 py-2 text-sm font-medium ${
                      createType === 'organization'
                        ? 'border-[#4CAF4F] bg-[#E8F5E9] text-[#2E7D32]'
                        : 'border-[#E5E7EB] bg-[#F5F7FA] text-[#717171]'
                    }`}
                  >
                    Team
                  </button>
                </div>
              </div>

              {createType === 'individual' ? (
                <p className="rounded-lg border border-[#E5E7EB] bg-[#F5F7FA] p-3 text-xs text-[#4D4D4D]">
                  Creates or retrieves your personal workspace bound to your Firebase UID.
                </p>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#717171]">
                      Team Workspace Name *
                    </label>
                    <input
                      required
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder="Production Ops Team"
                      className="mt-1 w-full rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#717171]">
                      Organization Name (optional)
                    </label>
                    <input
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="Acme Corp"
                      className="mt-1 w-full rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#717171]">
                      Description (optional)
                    </label>
                    <input
                      value={teamDesc}
                      onChange={(e) => setTeamDesc(e.target.value)}
                      placeholder="Primary infrastructure monitoring workspace"
                      className="mt-1 w-full rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {createError && (
                <p className="rounded bg-rose-50 p-2 text-xs text-rose-700">{createError}</p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-md border border-[#E5E7EB] px-4 py-2 text-sm font-medium text-[#4D4D4D] hover:bg-[#F5F7FA]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-md bg-[#4CAF4F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#43A047] disabled:opacity-50"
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
