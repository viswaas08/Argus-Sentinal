import { useState } from 'react';
import { Shield, Server, KeyRound, Puzzle, Activity, Settings } from 'lucide-react';
import { SetupWizardPage } from './pages/SetupWizardPage';
import { RegistrationPage, type RegisteredMachineInfo } from './pages/RegistrationPage';
import { IntegrationCenterPage } from './pages/IntegrationCenterPage';
import { UpdatesLifecyclePage } from './pages/UpdatesLifecyclePage';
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
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-68 flex-col border-r border-slate-800 bg-slate-900/60 p-4">
        <div className="flex items-center gap-2.5 border-b border-slate-800 pb-4">
          <Shield className="h-6 w-6 text-cyan-400" />
          <div>
            <h1 className="text-sm font-bold tracking-tight">Argus Connection Center</h1>
            <p className="text-[11px] text-slate-400">Desktop Bootstrapper v1.0.0</p>
          </div>
        </div>

        <nav className="mt-4 flex-1 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                disabled={item.locked}
                onClick={() => setSection(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300'
                    : item.locked
                    ? 'cursor-not-allowed text-slate-600'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.locked && <span className="text-[10px] uppercase text-slate-600">Locked</span>}
              </button>
            );
          })}
        </nav>

        <div className="space-y-1.5 border-t border-slate-800 pt-3 text-xs">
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
          <div className="max-w-3xl space-y-3">
            <h2 className="text-2xl font-bold">Services & Docker Monitoring</h2>
            <p className="text-sm text-slate-400">
              OS: {systemInfo?.os || 'unknown'} • IPC Endpoint: <code>{serviceStatus?.ipcEndpoint}</code>
            </p>
          </div>
        )}
        {section === 'diagnostics' && (
          <div className="max-w-3xl space-y-3">
            <h2 className="text-2xl font-bold">Diagnostics & Security</h2>
            <p className="text-sm text-slate-400">
              Connection Center runs as interactive user; privileged monitoring executes inside the
              least-privilege Host Service over authenticated local IPC.
            </p>
          </div>
        )}
        {section === 'updates' && <UpdatesLifecyclePage serviceStatus={serviceStatus} />}
      </main>
    </div>
  );
}

function StatusPill({ label, ok, text }: { label: string; ok: boolean; text: string }) {
  return (
    <div className="flex items-center justify-between rounded bg-slate-950 px-2.5 py-1.5">
      <span className="text-slate-400">{label}</span>
      <span className={ok ? 'font-medium text-emerald-400' : 'font-medium text-amber-400'}>
        {text}
      </span>
    </div>
  );
}

export default App;
