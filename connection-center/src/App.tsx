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
    <div className="flex min-h-screen bg-[#F5F7FA] text-[#4D4D4D]">
      <aside className="flex w-72 flex-col border-r border-[#E5E7EB] bg-[#FFFFFF] p-5 shadow-xs">
        <div className="flex items-center gap-3 border-b border-[#E5E7EB] pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#E8F5E9] text-[#4CAF4F]">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-[#263238]">Argus Connection Center</h1>
            <p className="text-[11px] text-[#717171]">Host Bootstrapper v1.0.10</p>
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
                    ? 'bg-[#E8F5E9] text-[#2E7D32] ring-1 ring-[#4CAF4F]/30'
                    : item.locked
                    ? 'cursor-not-allowed text-[#9CA3AF]'
                    : 'text-[#4D4D4D] hover:bg-[#F5F7FA] hover:text-[#263238]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-[#4CAF4F]' : ''}`} />
                  {item.label}
                </span>
                {item.locked && <span className="text-[10px] font-semibold uppercase text-[#9CA3AF]">Locked</span>}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-[#E5E7EB] pt-4 text-xs">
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
          <div className="max-w-3xl space-y-3 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-xs">
            <h2 className="text-2xl font-bold text-[#263238]">Services &amp; Docker Monitoring</h2>
            <p className="text-sm text-[#717171]">
              OS: {systemInfo?.os || 'unknown'} • IPC Endpoint:{' '}
              <code className="rounded bg-[#F5F7FA] px-1.5 py-0.5 text-[#263238]">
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
    <div className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#F5F7FA] px-3 py-1.5">
      <span className="text-[#717171]">{label}</span>
      <span
        className={
          ok
            ? 'rounded bg-[#E8F5E9] px-1.5 py-0.5 font-semibold text-[#2E7D32]'
            : 'rounded bg-[#FFF8E1] px-1.5 py-0.5 font-semibold text-[#B45309]'
        }
      >
        {text}
      </span>
    </div>
  );
}

export default App;
