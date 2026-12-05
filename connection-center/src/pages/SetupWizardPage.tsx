import { useRef, useState } from 'react';
import { ShieldCheck, Server, AlertCircle, Wrench, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  checkHostService,
  detectSystem,
  installHostService,
  invokeHostIpc,
  parseInstallError,
  type InstallDiagnostics,
  type ServiceStatus,
  type SystemInfo,
} from '../services/tauriBridge';

export type WizardStep = 'welcome' | 'compatibility' | 'install_required' | 'progress' | 'verified';

interface SetupWizardProps {
  onServiceVerified: (sys: SystemInfo, svc: ServiceStatus) => void;
}

export function SetupWizardPage({ onServiceVerified }: SetupWizardProps) {
  const [step, setStep] = useState<WizardStep>('welcome');
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [svcStatus, setSvcStatus] = useState<ServiceStatus | null>(null);
  const [diagnostics, setDiagnostics] = useState<InstallDiagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const runCompatibilityCheck = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setDiagnostics(null);
    setBusy(true);
    try {
      const sys = await detectSystem();
      setSysInfo(sys);
      const svc = await checkHostService();
      setSvcStatus(svc);
      if (svc.installed && svc.running && svc.healthy) {
        try {
          const ipc = await invokeHostIpc('get_service_status');
          if (ipc.ok) {
            setStep('verified');
            onServiceVerified(sys, svc);
            return;
          }
        } catch {
          // IPC unavailable while service is running -> allow repair/compatibility screen
        }
      }
      setStep('compatibility');
    } catch (err) {
      setDiagnostics(parseInstallError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const executeInstallAndVerify = async () => {
    setDiagnostics(null);
    setStep('progress');
    try {
      const installedSvc = await installHostService();
      if (!installedSvc.installed || !installedSvc.running || !installedSvc.healthy) {
        throw new Error(installedSvc.message || 'Host Service is not running after installation');
      }
      const ipc = await invokeHostIpc('get_service_status');
      if (!ipc.ok) {
        throw new Error(
          String(ipc.error || 'Authenticated IPC handshake failed after installation')
        );
      }
      const sys = sysInfo || (await detectSystem());
      setSvcStatus(installedSvc);
      setStep('verified');
      onServiceVerified(sys, installedSvc);
    } catch (err) {
      setDiagnostics(parseInstallError(err));
      setStep('install_required');
    }
  };

  const installAndVerifyService = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await executeInstallAndVerify();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const repairOrRollback = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setDiagnostics(null);
    setBusy(true);
    try {
      const current = await checkHostService();
      if (current.installed) {
        try {
          await invokeHostIpc('request_safe_service_restart', { mode: 'repair' });
        } catch {
          // Service may be stopped or IPC broken; proceed with elevated repair install
        }
      }
      await executeInstallAndVerify();
    } catch (err) {
      setDiagnostics(parseInstallError(err));
      setStep('install_required');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {diagnostics && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{diagnostics.message}</span>
          </div>
          <div className="grid gap-1 sm:grid-cols-2 text-[11px] text-rose-200/90">
            {diagnostics.failedStage && <p>Failed Stage: <code>{diagnostics.failedStage}</code></p>}
            {diagnostics.windowsErrorCode && <p>Windows Error: <code>{diagnostics.windowsErrorCode}</code></p>}
            {diagnostics.powershellExitCode !== undefined && diagnostics.powershellExitCode !== null && (
              <p>Exit Code: <code>{diagnostics.powershellExitCode}</code></p>
            )}
            {diagnostics.expectedPath && <p>Expected Path: <code>{diagnostics.expectedPath}</code></p>}
            {diagnostics.actualPath && <p>Actual Path: <code>{diagnostics.actualPath}</code></p>}
            {diagnostics.serviceRegistered !== undefined && (
              <p>Service Registered: {String(diagnostics.serviceRegistered)}</p>
            )}
            {diagnostics.serviceRunning !== undefined && (
              <p>Service Running: {String(diagnostics.serviceRunning)}</p>
            )}
            {diagnostics.logFile && <p>Log File: <code>{diagnostics.logFile}</code></p>}
          </div>
          {diagnostics.correctiveAction && (
            <p className="font-medium text-amber-200">
              Suggested Action: {diagnostics.correctiveAction}
            </p>
          )}
        </div>
      )}

      {step === 'welcome' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex items-center gap-2.5 text-cyan-400">
            <ShieldCheck className="h-6 w-6" />
            <h2 className="text-xl font-bold text-slate-100">Welcome to Argus Sentinel</h2>
          </div>
          <p className="mt-3 text-sm text-slate-400">
            Argus Connection Center installs and verifies the mandatory background Host Monitoring
            Service, registers this machine with your organization, and configures integrations.
            Closing Connection Center does not stop background monitoring.
          </p>
          <button
            onClick={runCompatibilityCheck}
            disabled={busy}
            className="mt-6 rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            {busy ? 'Checking System...' : 'Check System Compatibility'}
          </button>
        </div>
      )}

      {step === 'compatibility' && sysInfo && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <h2 className="text-xl font-bold">System Compatibility</h2>
          <div className="grid gap-3 sm:grid-cols-2 text-sm">
            <div className="rounded-lg bg-slate-950 p-3">
              <span className="text-xs text-slate-400">Operating System</span>
              <p className="font-semibold uppercase">
                {sysInfo.os} ({sysInfo.arch})
              </p>
            </div>
            <div className="rounded-lg bg-slate-950 p-3">
              <span className="text-xs text-slate-400">WebView2 / Runtime</span>
              <p className="font-semibold text-emerald-400">
                {sysInfo.webview2Available ? 'Compatible' : 'Install Required'}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            <p className="font-semibold">Mandatory Host Service Required</p>
            <p className="mt-1 text-xs text-amber-300/90">
              {svcStatus?.message || 'Host Service is not installed.'} Machine registration remains
              locked until the Host Service is installed and passes its IPC health check.
            </p>
          </div>

          <button
            onClick={() => setStep('install_required')}
            className="rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950"
          >
            Continue to Service Installation
          </button>
        </div>
      )}

      {step === 'install_required' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-cyan-400" />
            <h2 className="text-xl font-bold">Install Argus Host Monitoring Service</h2>
          </div>
          <p className="text-sm text-slate-400">
            Administrator / sudo authorization is requested only for service installation. Once
            installed, the service runs under a least-privilege account and communicates via{' '}
            <code>{svcStatus?.ipcEndpoint || 'local IPC'}</code>.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={installAndVerifyService}
              disabled={busy}
              className="rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
            >
              {diagnostics ? 'Retry Installation' : 'Install & Verify Host Service'}
            </button>
            <button
              onClick={repairOrRollback}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2.5 text-sm hover:bg-slate-800 disabled:opacity-50"
            >
              <Wrench className="h-4 w-4" /> Repair / Rollback
            </button>
          </div>
        </div>
      )}

      {step === 'progress' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center">
          <RefreshCw className="mx-auto h-8 w-8 animate-spin text-cyan-400" />
          <h2 className="mt-4 text-lg font-semibold">Installing & Verifying Host Service...</h2>
          <p className="mt-1 text-xs text-slate-400">
            Validating bundled binary, registering Windows/Linux service, and verifying IPC handshake.
          </p>
        </div>
      )}

      {step === 'verified' && svcStatus && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-3">
          <div className="flex items-center gap-2 text-emerald-300">
            <CheckCircle2 className="h-6 w-6" />
            <h2 className="text-xl font-bold">Host Service Verified</h2>
          </div>
          <p className="text-sm text-slate-200">{svcStatus.message}</p>
          <p className="text-xs text-slate-400">
            IPC Endpoint: <code>{svcStatus.ipcEndpoint}</code> • Version: {svcStatus.version}
          </p>
        </div>
      )}
    </div>
  );
}
