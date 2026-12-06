import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Menu, X } from 'lucide-react';
import { StatusIndicator, type Tone } from './ui/ExecutiveUI';

export interface SimulatorNavTab {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface SimulatorShellProps {
  appName: string;
  appSubtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  deviceId: string;
  deviceDetail: string;
  status: string;
  lastSyncedAt: string | null;
  tabs: SimulatorNavTab[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

function statusToTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s === 'healthy' || s === 'running') return 'healthy';
  if (s === 'degraded' || s === 'warning') return 'warning';
  if (s === 'unhealthy' || s === 'critical') return 'critical';
  return 'neutral';
}

export function SimulatorShell({
  appName,
  appSubtitle,
  icon: Icon,
  deviceId,
  deviceDetail,
  status,
  lastSyncedAt,
  tabs,
  activeTab,
  onSelectTab,
  headerActions,
  children,
}: SimulatorShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white p-4 text-[#182230]">
      <div className="space-y-5">
        <div className="flex items-center justify-between border-b border-[#E4E7EC] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#344B67] text-white">
              <Icon className="h-4 w-4" />
            </span>
            <div>
              <p className="font-display text-sm font-bold text-[#182230]">{appName}</p>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#54799F]">
                {appSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
            className="rounded p-1 text-[#667085] hover:bg-[#F5F7FA] md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1" aria-label="Simulator navigation">
          <p className="px-2.5 pb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#667085]">
            Simulator Views
          </p>
          {tabs.map((tab) => {
            const TabIcon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onSelectTab(tab.id);
                  setMobileOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition ${
                  active
                    ? 'bg-[#344B67] text-white'
                    : 'text-[#667085] hover:bg-[#F5F7FA] hover:text-[#182230]'
                }`}
              >
                <TabIcon className="h-4 w-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[#E4E7EC] pt-4">
        <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3 text-xs">
          <p className="font-mono text-[10px] font-semibold uppercase text-[#27845A]">
            ● Virtual Device
          </p>
          <p className="mt-1 font-mono text-xs font-semibold text-[#182230]">{deviceId}</p>
          <p className="mt-0.5 text-[11px] text-[#667085]">{deviceDetail}</p>
          <p className="mt-1 font-mono text-[10px] text-[#667085]">
            No host OS access · Mock environment
          </p>
        </div>
        <Link
          to="/app/monitoring"
          className="flex items-center justify-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-2 text-xs font-medium text-[#344B67] hover:bg-[#F5F7FA]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Argus Sentinel
        </Link>
      </div>
    </div>
  );

  const activeLabel = tabs.find((t) => t.id === activeTab)?.label || 'Overview';

  return (
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#182230]">
      <aside className="hidden w-60 shrink-0 border-r border-[#E4E7EC] bg-white md:block">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-[#182230]/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 border-r border-[#E4E7EC] bg-white">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-[#E4E7EC] p-1.5 text-[#182230] hover:bg-[#F5F7FA] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2">
              <span className="rounded border border-[#54799F]/30 bg-[#54799F]/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#344B67]">
                Simulation
              </span>
              <span className="font-display text-sm font-semibold text-[#182230]">
                {appName} / {activeLabel}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {lastSyncedAt && (
              <span className="font-mono text-[11px] text-[#667085]">
                Synced {lastSyncedAt}
              </span>
            )}
            <StatusIndicator tone={statusToTone(status)} label={status} />
            {headerActions}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-6xl space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
