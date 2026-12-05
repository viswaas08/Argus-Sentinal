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
  LogOut,
  Terminal,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';

const navItems = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard },
  { to: '/app/monitoring', label: 'Host Monitoring', icon: Server },
  { to: '/app/ai-ops', label: 'AI Operations', icon: Bot },
  { to: '/app/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/app/agents', label: 'Agents', icon: Cpu },
  { to: '/app/recovery', label: 'Recovery Center', icon: CheckCircle2 },
  { to: '/app/finops', label: 'Cost Optimization', icon: Coins },
  { to: '/app/team', label: 'Workspace & Team', icon: Users },
];

export function WorkspaceLayout() {
  const { user, isPlatformAdmin, signOut } = useAuth();
  const { workspaces, activeWorkspace, switchWorkspace } = useTenant();
  const location = useLocation();

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 flex-col border-r border-slate-800 bg-slate-900/50">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4">
          <Shield className="h-6 w-6 text-cyan-400" />
          <span className="font-bold tracking-tight">Argus Sentinel</span>
        </div>

        <div className="border-b border-slate-800 p-4">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Active Workspace
          </label>
          <select
            value={activeWorkspace?.org.id || ''}
            onChange={(e) => switchWorkspace(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {workspaces.map((w) => (
              <option key={w.org.id} value={w.org.id}>
                {w.org.name} ({w.role})
              </option>
            ))}
          </select>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}

          {isPlatformAdmin && (
            <Link
              to="/developer-admin"
              className="mt-4 flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-300 hover:bg-amber-500/20"
            >
              <Terminal className="h-4 w-4" />
              Developer Console
            </Link>
          )}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <p className="truncate text-xs text-slate-400">{user?.email}</p>
          <button
            onClick={() => signOut()}
            className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        <Outlet />
      </main>
    </div>
  );
}
