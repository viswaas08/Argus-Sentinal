import React, { useEffect, useRef, useState } from 'react';
import { collection, doc, limit, onSnapshot, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Activity,
  AlertTriangle,
  Globe,
  Terminal,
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
import { db, isFirebaseConfigured } from '../lib/firebase';
import {
  defaultDesignatedApiKey,
  hashSimulatorApiKey,
  subscribeSimulatorFirestore,
  type ExternalFirebaseConfig,
  type SimulatorTelemetryDoc,
} from '../services/simulators/firestoreBridge';
import { computeDynamicSimulatorState } from '../services/simulators/simRuntime';
import { recordOrUpdateSimulatorIncident } from '../services/intelligence/incidentRecorder';
import { ArgusLogo } from './ui/ArgusLogo';
import type { WorkspaceType } from '../types/tenant';

const navGroups = [
  {
    label: 'Workspace',
    items: [
      { to: '/app', label: 'Overview', icon: LayoutDashboard },
      { to: '/app/applications', label: 'Applications', icon: Globe },
      { to: '/app/monitoring', label: 'Live Monitoring', icon: Activity },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/app/incidents', label: 'Incidents & Recovery', icon: AlertTriangle },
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
  const lastExternalSimUpdateRef = useRef<Record<string, number>>({});
  const latestSimStateRef = useRef<Record<string, SimulatorTelemetryDoc>>({});
  const connectedSimAppsRef = useRef<Array<{ applicationId: string; displayName: string }>>([]);

  useEffect(() => {
    const firestore = db;
    const orgId = activeWorkspace?.org.id;
    if (!firestore || !orgId || !isFirebaseConfigured) return;

    let simUnsubs: Array<() => void> = [];
    const unsubApps = onSnapshot(
      query(collection(firestore, 'organizations', orgId, 'applications'), limit(25)),
      (snap) => {
        simUnsubs.forEach((fn) => fn());
        const enabledSims = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
          .filter((c) => c.connectionType === 'firestore_db' && c.enabled !== false);

        connectedSimAppsRef.current = enabledSims.map((c) => ({
          applicationId: String(c.applicationId || c.id),
          displayName: String(c.displayName || c.applicationId || c.id),
        }));

        simUnsubs = enabledSims.map((c) => {
          const appId = String(c.applicationId || c.id);
          const displayName = String(c.displayName || appId);
          const externalConfig = (c.externalFirebaseConfig as ExternalFirebaseConfig | null) || null;
          return subscribeSimulatorFirestore({
            orgId,
            applicationId: appId,
            displayName,
            externalConfig,
            onSnapshotData: (analyzed) => {
              lastExternalSimUpdateRef.current[appId] = Date.now();
              latestSimStateRef.current[appId] = analyzed.telemetry;
              void recordOrUpdateSimulatorIncident({
                orgId,
                applicationId: appId,
                displayName,
                analyzed,
              });
            },
          });
        });
      }
    );

    // Keep all connected simulators dynamically updating healthy telemetry when tabs aren't open
    const dynamicPulseTimer = window.setInterval(() => {
      if (!user) return;
      for (const app of connectedSimAppsRef.current) {
        const lastSeen = lastExternalSimUpdateRef.current[app.applicationId] || 0;
        if (Date.now() - lastSeen < 6500) continue;
        const prevDoc = latestSimStateRef.current[app.applicationId] || {
          applicationId: app.applicationId,
          status: 'healthy',
          simulationMode: true,
          cpuUsagePercent: 30,
          memoryUsagePercent: 45,
          diskUsagePercent: 52,
          averageLatencyMs: 24,
          dependencies: { database: 'healthy', network: 'healthy' },
          activeScenario: 'none',
        };
        const nextDoc = computeDynamicSimulatorState(prevDoc, false);
        latestSimStateRef.current[app.applicationId] = nextDoc;
        void (async () => {
          try {
            const keyHash = await hashSimulatorApiKey(defaultDesignatedApiKey(app.applicationId));
            await setDoc(
              doc(firestore, 'organizations', orgId, 'simulatorSync', app.applicationId),
              {
                ...nextDoc,
                orgId,
                applicationId: app.applicationId,
                designatedApiKeyHash: keyHash,
                simulationMode: true,
                updatedByUid: user.uid,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          } catch {
            // Ignore transient sync error
          }
        })();
      }
    }, 8000);

    return () => {
      unsubApps();
      simUnsubs.forEach((fn) => fn());
      window.clearInterval(dynamicPulseTimer);
    };
  }, [activeWorkspace?.org.id, user]);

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
    <div className="flex h-full flex-col bg-white text-[#182230]">
      <div className="flex items-center justify-between border-b border-[#E4E7EC] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <ArgusLogo className="h-7 w-7" />
          <span className="font-display text-base font-bold tracking-tight text-[#182230]">
            Argus Sentinel
          </span>
        </div>
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="rounded p-1 text-[#667085] hover:bg-[#F5F7FA] md:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="border-b border-[#E4E7EC] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor="workspace-selector"
            className="text-[11px] font-semibold uppercase tracking-wider text-[#667085]"
          >
            Workspace
          </label>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 text-[11px] font-medium text-[#344B67] hover:bg-[#E4E7EC]/60"
          >
            <Plus className="h-3 w-3" /> New
          </button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-xs text-[#667085]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading workspaces...
          </div>
        ) : workspaces.length === 0 ? (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="w-full rounded-md border border-[#344B67]/30 bg-[#344B67]/10 px-3 py-2 text-left text-xs font-medium text-[#344B67] hover:bg-[#344B67]/15"
          >
            + Create Personal or Team Workspace
          </button>
        ) : (
          <select
            id="workspace-selector"
            value={activeWorkspace?.org.id || ''}
            onChange={(e) => switchWorkspace(e.target.value)}
            className="w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-2 text-sm text-[#182230] focus:border-[#344B67] focus:outline-none"
          >
            {workspaces.map((w) => (
              <option key={w.org.id} value={w.org.id}>
                {w.org.name} — {w.org.type === 'individual' ? 'Individual' : 'Team'} ({w.role})
              </option>
            ))}
          </select>
        )}

        {error && <p className="text-[11px] text-[#C44747]">{error}</p>}

        {pendingInvitations.length > 0 && (
          <Link
            to="/app/profile"
            onClick={() => setMobileOpen(false)}
            className="block rounded-md border border-[#B7791F]/30 bg-[#B7791F]/10 px-2.5 py-1.5 text-[11px] text-[#B7791F] hover:bg-[#B7791F]/15"
          >
            {pendingInvitations.length} pending team invitation(s)
          </Link>
        )}
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-1">
            <p className="px-3 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#667085]">
              {group.label}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-[#344B67] text-white'
                      : 'text-[#667085] hover:bg-[#F5F7FA] hover:text-[#182230]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}

        {isPlatformAdmin && (
          <Link
            to="/developer-admin"
            onClick={() => setMobileOpen(false)}
            className="mt-2 flex items-center gap-2.5 rounded-md border border-[#B7791F]/30 bg-[#B7791F]/10 px-3 py-2 text-sm font-medium text-[#B7791F] hover:bg-[#B7791F]/15"
          >
            <Terminal className="h-4 w-4 shrink-0" />
            Admin Console
          </Link>
        )}
      </nav>

      <div className="border-t border-[#E4E7EC] p-3">
        <Link
          to="/app/profile"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 rounded-md p-1.5 hover:bg-[#F5F7FA]"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#344B67] text-xs font-bold text-white">
            {initials || <UserCircle className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#182230]">
              {profile?.displayName || 'Operator'}
            </p>
            <p className="truncate text-[11px] text-[#667085]">{user?.email}</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => signOut()}
          className="mt-1.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-[#667085] hover:bg-[#F5F7FA] hover:text-[#182230]"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  const currentSectionLabel =
    navGroups.flatMap((g) => g.items).find((i) => i.to === location.pathname)?.label || 'Workspace';

  return (
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#182230]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-[#E4E7EC] bg-white md:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-[#182230]/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 border-r border-[#E4E7EC] bg-white">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        {/* Consistent Top Bar */}
        <header className="flex items-center justify-between border-b border-[#E4E7EC] bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-[#E4E7EC] p-1.5 text-[#182230] hover:bg-[#F5F7FA] md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-[#667085]">
              <span className="hidden sm:inline">Operations</span>
              <span className="hidden sm:inline">/</span>
              <span className="font-display text-sm font-semibold text-[#182230]">
                {currentSectionLabel}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#27845A]/25 bg-[#27845A]/10 px-2.5 py-1 text-[11px] font-medium text-[#27845A]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#27845A]" />
              Browser Session Active
            </span>
            <Link
              to="/app/profile"
              className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1 text-xs font-medium text-[#344B67] hover:bg-[#E4E7EC]/60"
            >
              Account
            </Link>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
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
