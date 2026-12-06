import { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import { computeDynamicSimulatorState, useSimulatorSync } from '../../services/simulators/simRuntime';
import { SimulatorTopBar } from '../../components/SimulatorTopBar';
import { generateRandomAiErrorTemplate } from '../../services/ai/workerAiClient';

function generateRegistrationKey(): string {
  const part = () => Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ARGUS-REG-${part()}-${part()}`;
}

export function AgentServiceSimPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const [deviceName, setDeviceName] = useState('Edge Telemetry Agent Node-01');
  const [deviceId] = useState(() => `sim-dev-${Math.random().toString(36).slice(2, 8)}`);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [claimStatus, setClaimStatus] = useState<'unregistered' | 'pending_claim' | 'claimed'>('unregistered');
  const [registerBusy, setRegisterBusy] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [autoTick, setAutoTick] = useState(true);
  const [lastAiError, setLastAiError] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const { state, setState, syncEnabled, setSyncEnabled, lastSyncedAt, commandLog, syncError, pushNow } =
    useSimulatorSync({
      applicationId: 'agent-service-simulator',
      initialState: {
        applicationId: 'agent-service-simulator',
        status: 'healthy',
        simulationMode: true,
        cpuUsagePercent: 26,
        memoryUsagePercent: 41,
        diskUsagePercent: 48,
        averageLatencyMs: 22,
        dependencies: { database: 'healthy', network: 'healthy' },
        activeScenario: 'none',
      },
      onExecuteCommand: (actionId, targetId) => {
        setState((prev) => ({
          ...prev,
          status: 'healthy',
          cpuUsagePercent: 24,
          memoryUsagePercent: 39,
          averageLatencyMs: 19,
          dependencies: { database: 'healthy', network: 'healthy' },
          activeScenario: 'none',
        }));
        return { message: `Agent service executed ${actionId} on ${targetId}; device restored to healthy.` };
      },
    });

  // Load persisted one-code-per-device registration if already issued in this browser
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('argus_sim_agent_reg_key');
      if (saved) {
        setIssuedKey(saved);
        setClaimStatus('pending_claim');
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  // Watch claim status in Firestore
  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId || !issuedKey) return;
    return onSnapshot(doc(firestore, 'organizations', orgId, 'agentRegistrations', issuedKey), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as { status?: string };
      if (data.status === 'claimed') {
        setClaimStatus('claimed');
      } else {
        setClaimStatus('pending_claim');
      }
    });
  }, [orgId, issuedKey]);

  // Live telemetry ticker with dynamic status transitions
  useEffect(() => {
    if (!autoTick) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      setState((prev) => computeDynamicSimulatorState(prev, tick % 4 === 0));
    }, 4000);
    return () => window.clearInterval(timer);
  }, [autoTick, setState]);

  const handleRegisterDevice = async () => {
    if (!orgId || !user || issuedKey) return;
    setRegError(null);
    setRegisterBusy(true);
    const code = generateRegistrationKey();
    const label = deviceName.trim() || 'Edge Telemetry Agent Node-01';
    const payload = {
      orgId,
      code,
      deviceId,
      deviceName: label,
      applicationId: 'agent-service-simulator',
      status: 'pending_claim',
      simulationMode: true,
      createdByUid: user.uid,
    };

    try {
      try {
        window.localStorage.setItem('argus_sim_agent_reg_key', code);
        const existingMap = JSON.parse(
          window.localStorage.getItem('argus_agent_registrations') || '{}'
        ) as Record<string, unknown>;
        existingMap[code] = payload;
        window.localStorage.setItem('argus_agent_registrations', JSON.stringify(existingMap));
      } catch {
        // Ignore storage error
      }

      if (db) {
        const firestoreWrite = setDoc(
          doc(db, 'organizations', orgId, 'agentRegistrations', code),
          {
            ...payload,
            createdAt: serverTimestamp(),
          }
        );
        await Promise.race([
          firestoreWrite,
          new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
        ]);
      }

      setIssuedKey(code);
      setClaimStatus('pending_claim');
    } catch (err) {
      // Even if Firestore is blocked by a browser ad-blocker, local pairing key was issued
      setIssuedKey(code);
      setClaimStatus('pending_claim');
      setRegError(
        err instanceof Error
          ? `Firestore sync blocked (${err.message}); using local browser pairing.`
          : null
      );
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleCopyKey = async () => {
    if (!issuedKey) return;
    try {
      await navigator.clipboard.writeText(issuedKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleAiRandomError = async () => {
    setAiLoading(true);
    try {
      const tpl = await generateRandomAiErrorTemplate('agent-service-simulator');
      setLastAiError(`${tpl.name} (${tpl.generatedBy === 'adaptation_ai' ? 'Adaptation AI' : 'Template'})`);
      setState((prev) => ({
        ...prev,
        status: tpl.status,
        cpuUsagePercent: tpl.cpuUsagePercent,
        memoryUsagePercent: tpl.memoryUsagePercent,
        diskUsagePercent: tpl.diskUsagePercent,
        averageLatencyMs: tpl.averageLatencyMs,
        dependencies: { database: tpl.dbStatus, network: 'healthy' },
        activeScenario: tpl.activeScenario,
      }));
    } finally {
      setAiLoading(false);
    }
  };

  const handleResetHealthy = () => {
    setLastAiError(null);
    setState((prev) => ({
      ...prev,
      status: 'healthy',
      cpuUsagePercent: 25,
      memoryUsagePercent: 40,
      diskUsagePercent: 48,
      averageLatencyMs: 20,
      dependencies: { database: 'healthy', network: 'healthy' },
      activeScenario: 'none',
    }));
  };

  const toneClass =
    state.status === 'healthy'
      ? 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]'
      : state.status === 'degraded'
      ? 'border-[#B7791F]/30 bg-[#B7791F]/10 text-[#B7791F]'
      : 'border-[#C44747]/30 bg-[#C44747]/10 text-[#C44747]';

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#182230]">
      <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6">
        <SimulatorTopBar
          apiEndpoint={`${window.location.origin}/sim/agent`}
          currentState={state}
          onSendCustomMock={(next) => setState(next)}
        />
      </div>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-3 border-b border-[#E4E7EC] pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#54799F]">
              Simulated Agent Service • Fictional Device Node
            </p>
            <h1 className="font-display text-2xl font-bold text-[#182230] sm:text-3xl">
              {deviceName}
            </h1>
            <p className="mt-1 text-sm text-[#667085]">
              Fictional browser-based agent simulator. Register this device to generate a single-use
              registration key (1 key per device), then enter it in Argus Sentinel Add Connection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-md border px-3 py-1 text-xs font-semibold uppercase ${toneClass}`}>
              {state.status}
            </span>
            <button
              type="button"
              onClick={pushNow}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#182230] hover:bg-[#F5F7FA]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync Telemetry
            </button>
          </div>
        </div>

        {/* Asymmetric 7:5 Grid: Registration Workflow + Telemetry Overview */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-lg border border-[#E4E7EC] bg-white p-6 lg:col-span-7 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4E7EC] pb-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-5 w-5 text-[#344B67]" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[#182230]">
                    Device Registration & Key Pairing
                  </h2>
                  <p className="text-xs text-[#667085]">
                    Limited to one registration key per simulated device.
                  </p>
                </div>
              </div>
              <span className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1 font-mono text-[11px] text-[#667085]">
                {deviceId}
              </span>
            </div>

            {regError && (
              <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-3 py-2 text-xs text-[#C44747]">
                {regError}
              </div>
            )}

            <div className="space-y-3">
              <label className="block text-xs font-medium text-[#667085]">
                Simulated Device Label
                <input
                  value={deviceName}
                  disabled={Boolean(issuedKey)}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230] disabled:opacity-70"
                />
              </label>

              {!issuedKey ? (
                <button
                  type="button"
                  disabled={registerBusy || !orgId}
                  onClick={handleRegisterDevice}
                  className="inline-flex items-center gap-2 rounded-md bg-[#344B67] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {registerBusy ? 'Registering Device...' : 'Register Device'}
                </button>
              ) : (
                <div className="rounded-lg border border-[#E4E7EC] bg-[#F5F7FA] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#344B67]">
                      Issued Registration Key (1 per device)
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                        claimStatus === 'claimed'
                          ? 'bg-[#27845A]/15 text-[#27845A]'
                          : 'bg-[#B7791F]/15 text-[#B7791F]'
                      }`}
                    >
                      {claimStatus === 'claimed'
                        ? 'Claimed & Monitored by Sentinel'
                        : 'Awaiting Entry in Argus Sentinel'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-md border border-[#E4E7EC] bg-white px-3 py-2.5">
                    <code className="font-mono text-base font-semibold tracking-wider text-[#182230]">
                      {issuedKey}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyKey}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#344B67] hover:bg-[#F5F7FA]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copied ? 'Copied' : 'Copy Key'}
                    </button>
                  </div>

                  <p className="text-xs text-[#667085]">
                    Open <strong>Applications → Add Connection → Using Agent Service</strong> in Argus
                    Sentinel and enter this key to start monitoring this simulated device.
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-[#E4E7EC] bg-white p-6 lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4E7EC] pb-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#54799F]" />
                <h2 className="font-display text-base font-semibold text-[#182230]">
                  Simulated Host Telemetry
                </h2>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-[#667085]">
                <input
                  type="checkbox"
                  checked={syncEnabled}
                  onChange={(e) => setSyncEnabled(e.target.checked)}
                />
                Live Sync
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                <p className="text-xs text-[#667085]">CPU Load</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-[#182230]">
                  {state.cpuUsagePercent ?? 0}%
                </p>
              </div>
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                <p className="text-xs text-[#667085]">Memory</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-[#182230]">
                  {state.memoryUsagePercent ?? 0}%
                </p>
              </div>
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                <p className="text-xs text-[#667085]">Latency</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-[#182230]">
                  {state.averageLatencyMs ?? 0} ms
                </p>
              </div>
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3">
                <p className="text-xs text-[#667085]">Database Dep</p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#182230]">
                  {state.dependencies?.database || 'healthy'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={aiLoading}
                onClick={handleAiRandomError}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#B7791F]/40 bg-[#B7791F]/10 px-3 py-1.5 text-xs font-semibold text-[#B7791F] hover:bg-[#B7791F]/20 disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                {aiLoading ? 'Generating...' : 'Inject AI Error'}
              </button>
              <button
                type="button"
                onClick={handleResetHealthy}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#27845A]/40 bg-[#27845A]/10 px-3 py-1.5 text-xs font-semibold text-[#27845A] hover:bg-[#27845A]/20"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Healthy
              </button>
              <label className="ml-auto flex items-center gap-1.5 text-xs text-[#667085]">
                <input
                  type="checkbox"
                  checked={autoTick}
                  onChange={(e) => setAutoTick(e.target.checked)}
                />
                Auto-Tick
              </label>
            </div>

            {lastAiError && (
              <p className="font-mono text-[11px] text-[#B7791F]">Active scenario: {lastAiError}</p>
            )}
            {lastSyncedAt && (
              <p className="font-mono text-[11px] text-[#667085]">Last synced: {lastSyncedAt}</p>
            )}
            {syncError && <p className="text-xs text-[#C44747]">{syncError}</p>}
          </section>
        </div>

        {/* Recovery Command Execution Log */}
        <section className="rounded-lg border border-[#E4E7EC] bg-white p-5">
          <div className="mb-3 flex items-center gap-2 border-b border-[#E4E7EC] pb-2">
            <Server className="h-4 w-4 text-[#344B67]" />
            <h2 className="font-display text-sm font-semibold text-[#182230]">
              Executed Sentinel Recovery Commands
            </h2>
          </div>
          {commandLog.length === 0 ? (
            <p className="text-xs text-[#667085]">
              No recovery commands dispatched to this simulated agent yet.
            </p>
          ) : (
            <div className="space-y-2 text-xs">
              {commandLog.map((cmd) => (
                <div
                  key={cmd.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />
                    <span className="font-mono font-medium text-[#182230]">
                      {cmd.actionId} ({cmd.targetId})
                    </span>
                    <span className="text-[#667085]">— {cmd.message}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[#667085]">{cmd.executedAt}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
