import { useState } from 'react';
import { Shield, Server, KeyRound, Puzzle, Activity, Settings } from 'lucide-react';
import { SetupWizardPage } from './pages/SetupWizardPage';
import { RegistrationPage, type RegisteredMachineInfo } from './pages/RegistrationPage';
import { IntegrationCenterPage } from './pages/IntegrationCenterPage';
import { UpdatesLifecyclePage } from './pages/UpdatesLifecyclePage';
import { DiagnosticsLogsPage } from './pages/DiagnosticsLogsPage';
import type { ServiceStatus, SystemInfo } from './services/tauriBridge';

type DesktopSection =
  | 'setup'
  | 'registration'
  | 'integrations'
  | 'services'
  | 'diagnostics'
  | 'updates';

export function App() {
  const [section, setSection] = useState<DesktopSection>('setup');
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [serviceStatus, setServiceStatus] = useState<ServiceStatus | null>(null);
  const [machine, setMachine] = useState<RegisteredMachineInfo | null>(null);

  const serviceVerified = Boolean(serviceStatus?.installed && serviceStatus?.running && serviceStatus?.healthy);
  const machineRegistered = Boolean(machine);

  const navItems: { id: DesktopSection; label: string; icon: typeof Shield; locked?: boolean }[] = [
    { id: 'setup', label: '1. Setup & Service', icon: Server },
    { id: 'registration', label: '2. Machine Registration', icon: KeyRound, locked: !serviceVerified },
    { id: 'integrations', label: '3. Integration Center', icon: Puzzle, locked: !machineRegistered },
    { id: 'services', label: 'Services & Docker', icon: Activity, locked: !serviceVerified },
    { id: 'diagnostics', label: 'Diagnostics & Security', icon: Shield },
    { id: 'updates', label: 'Updates & Lifecycle', icon: Settings },
  ];

  return (
    <div className="flex min-h-screen bg-[#0F1115] text-slate-100">
      <aside className="flex w-72 flex-col border-r border-[#262B36] bg-[#161920] p-5">
        <div className="flex items-center gap-3 border-b border-[#262B36] pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-500/15 text-orange-400">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-100">Argus Connection Center</h1>
            <p className="text-[11px] text-slate-400">Host Bootstrapper v1.0.10</p>
          </div>
        </div>

        <nav className="mt-5 flex-1 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                disabled={item.locked}
                onClick={() => setSection(item.id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-sm font-medium transition ${
                  active
                    ? 'bg-orange-500/15 text-orange-400 ring-1 ring-orange-500/30'
                    : item.locked
                    ? 'cursor-not-allowed text-slate-600'
                    : 'text-slate-300 hover:bg-[#1E222B] hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-orange-400' : ''}`} />
                  {item.label}
                </span>
                {item.locked && <span className="text-[10px] font-semibold uppercase text-slate-600">Locked</span>}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-[#262B36] pt-4 text-xs">
          <StatusPill label="Host Service" ok={serviceVerified} text={serviceVerified ? 'Verified' : 'Required'} />
          <StatusPill label="Machine" ok={machineRegistered} text={machineRegistered ? 'Registered' : 'Unregistered'} />
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-8">
        {section === 'setup' && (
          <SetupWizardPage
            onServiceVerified={(sys, svc) => {
              setSystemInfo(sys);
              setServiceStatus(svc);
            }}
          />
        )}
        {section === 'registration' && (
          <RegistrationPage systemInfo={systemInfo} onRegistered={(info) => setMachine(info)} />
        )}
        {section === 'integrations' && machine && <IntegrationCenterPage machine={machine} />}
        {section === 'services' && (
          <div className="max-w-3xl space-y-3 rounded-lg border border-[#262B36] bg-[#161920] p-6">
            <h2 className="text-2xl font-bold text-slate-100">Services &amp; Docker Monitoring</h2>
            <p className="text-sm text-slate-400">
              OS: {systemInfo?.os || 'unknown'} • IPC Endpoint:{' '}
              <code className="rounded bg-[#0F1115] px-1.5 py-0.5 text-slate-200">
                {serviceStatus?.ipcEndpoint || '\\\\.\\pipe\\argus-sentinel-agent'}
              </code>
            </p>
          </div>
        )}
        {section === 'diagnostics' && <DiagnosticsLogsPage serviceStatus={serviceStatus} />}
        {section === 'updates' && <UpdatesLifecyclePage serviceStatus={serviceStatus} />}
      </main>
    </div>
  );
}

function StatusPill({ label, ok, text }: { label: string; ok: boolean; text: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-1.5">
      <span className="text-slate-400">{label}</span>
      <span
        className={
          ok
            ? 'rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-400'
            : 'rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300'
        }
      >
        {text}
      </span>
    </div>
  );
}

export default App;
