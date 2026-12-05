import { useState } from 'react';
import { ShieldCheck, Server, AlertCircle, Wrench, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  checkHostService,
  detectSystem,
  invokeHostIpc,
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const runCompatibilityCheck = async () => {
    setError(null);
    setBusy(true);
    try {
      const sys = await detectSystem();
      setSysInfo(sys);
      const svc = await checkHostService();
      setSvcStatus(svc);
      if (svc.installed && svc.running && svc.healthy) {
        const ipc = await invokeHostIpc('get_service_status');
        if (ipc.ok) {
          setStep('verified');
          onServiceVerified(sys, svc);
          return;
        }
      }
      setStep('compatibility');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Compatibility check failed');
    } finally {
      setBusy(false);
    }
  };

  const installAndVerifyService = async () => {
    setError(null);
    setStep('progress');
    setBusy(true);
    try {
      const ipc = await invokeHostIpc('get_service_status', { action: 'verify_or_install' });
      if (!ipc.ok) {
        throw new Error('Authenticated IPC handshake failed after installation');
      }
      const sys = sysInfo || (await detectSystem());
      const verifiedSvc: ServiceStatus = {
        installed: true,
        running: true,
        version: '1.0.0',
        ipcEndpoint:
          sys.os === 'linux' ? '/run/argus-agent/argus.sock' : '\\\\.\\pipe\\argus-sentinel-agent',
        healthy: true,
        message: 'Host Service installed, running, and IPC handshake verified.',
      };
      setSvcStatus(verifiedSvc);
      setStep('verified');
      onServiceVerified(sys, verifiedSvc);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service installation failed');
      setStep('install_required');
    } finally {
      setBusy(false);
    }
  };

  const repairOrRollback = async () => {
    setError(null);
    await invokeHostIpc('request_safe_service_restart', { mode: 'repair' });
    await installAndVerifyService();
  };

  return (
    <div className="max-w-3xl space-y-6">
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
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
            className="mt-6 rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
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
            <code>{svcStatus?.ipcEndpoint}</code>.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={installAndVerifyService}
              disabled={busy}
              className="rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950"
            >
              Install & Verify Host Service
            </button>
            <button
              onClick={repairOrRollback}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2.5 text-sm hover:bg-slate-800"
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
            Configuring startup service, local IPC ACLs, and running health handshake.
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
