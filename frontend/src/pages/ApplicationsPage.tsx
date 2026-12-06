import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { validateApiBaseUrl } from '../lib/apiHub';
import { type RecoveryCapability } from '../services/recovery/recoveryClient';
import {
  defaultDesignatedApiKey,
  hashSimulatorApiKey,
  type ExternalFirebaseConfig,
} from '../services/simulators/firestoreBridge';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

export interface SimApplicationRecord {
  id: string;
  applicationId: string;
  displayName: string;
  applicationType: string;
  connectionType?: 'https_api' | 'firestore_db';
  baseUrl: string;
  externalFirebaseConfig?: ExternalFirebaseConfig | null;
  status: string;
  enabled: boolean;
  lastCheckedAt?: string;
  lastResponseTimeMs?: number | null;
  lastError?: string | null;
  capabilities?: string[];
  recoveryCapabilities?: RecoveryCapability[];
}

const KNOWN_APPS: Array<{
  applicationId: string;
  displayName: string;
  applicationType: string;
}> = [
  {
    applicationId: 'kernelwatch-linux',
    displayName: 'KernelWatch — Linux Host',
    applicationType: 'linux-service',
  },
  {
    applicationId: 'windows-health-simulator',
    displayName: 'Windows Health Monitor',
    applicationType: 'windows-service',
  },
  {
    applicationId: 'infrapulse-simulator',
    displayName: 'InfraPulse Fleet',
    applicationType: 'infrastructure',
  },
];

function detectApplicationByApiKey(rawKey: string) {
  const trimmed = rawKey.trim();
  return KNOWN_APPS.find((app) => defaultDesignatedApiKey(app.applicationId) === trimmed) || null;
}

export function ApplicationsPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;
  const canEdit =
    activeWorkspace?.role === 'owner' ||
    activeWorkspace?.role === 'admin' ||
    activeWorkspace?.role === 'manager';

  const [apps, setApps] = useState<SimApplicationRecord[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [connectionMode, setConnectionMode] = useState<'api_key' | 'agent_service'>('api_key');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [agentRegKey, setAgentRegKey] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    return onSnapshot(collection(firestore, 'organizations', orgId, 'applications'), (snap) => {
      setApps(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SimApplicationRecord));
    });
  }, [orgId]);

  const defaultRecoveryCaps = (): RecoveryCapability[] => [
    {
      actionId: 'restart-simulated-service',
      displayName: 'Restart service',
      description: 'Restarts allowlisted services',
      targetTypes: ['service'],
      risk: 'medium',
      requiresApproval: true,
      enabled: true,
    },
    {
      actionId: 'reconnect-simulated-database',
      displayName: 'Reconnect database',
      description: 'Restores degraded database connection pools',
      targetTypes: ['database'],
      risk: 'low',
      requiresApproval: true,
      enabled: true,
    },
  ];

  const handleAddByApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const firestore = db;
    if (!firestore || !orgId || !user || !canEdit) return;
    setError(null);
    setSuccessMsg(null);

    const urlCheck = validateApiBaseUrl(websiteUrl.trim());
    if (!urlCheck.valid || !urlCheck.normalized) {
      setError(urlCheck.error || 'Please enter a valid https:// website URL.');
      return;
    }

    const matched = detectApplicationByApiKey(apiKey);
    if (!matched) {
      setError('Unrecognized API key. Check the designated key and try again.');
      return;
    }

    setConnecting(true);
    try {
      const keyHash = await hashSimulatorApiKey(apiKey);
      await setDoc(
        doc(firestore, 'organizations', orgId, 'applications', matched.applicationId),
        {
          orgId,
          applicationId: matched.applicationId,
          displayName: matched.displayName,
          applicationType: matched.applicationType,
          connectionType: 'firestore_db',
          baseUrl: urlCheck.normalized,
          designatedApiKeyHash: keyHash,
          status: 'active',
          enabled: true,
          lastCheckedAt: new Date().toISOString(),
          lastResponseTimeMs: 12,
          lastError: null,
          capabilities: ['health', 'status', 'metrics', 'database', 'recovery'],
          recoveryCapabilities: defaultRecoveryCaps(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setSuccessMsg(`Connected to ${matched.displayName} via API Key.`);
      setWebsiteUrl('');
      setApiKey('');
      setShowAddForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add connection');
    } finally {
      setConnecting(false);
    }
  };

  const handleAddByAgentService = async (e: React.FormEvent) => {
    e.preventDefault();
    const firestore = db;
    if (!firestore || !orgId || !user || !canEdit) return;
    setError(null);
    setSuccessMsg(null);

    const code = agentRegKey.trim().toUpperCase();
    if (!code) {
      setError('Enter the device registration key generated in the Agent Simulator.');
      return;
    }

    setConnecting(true);
    try {
      type AgentRegRecord = {
        status?: string;
        deviceName?: string;
        deviceId?: string;
        applicationId?: string;
      };
      let regData: AgentRegRecord | null = null;
      let foundInFirestore = false;

      const regRef = doc(firestore, 'organizations', orgId, 'agentRegistrations', code);
      try {
        const regSnap = await Promise.race([
          getDoc(regRef),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
        ]);
        if (regSnap && regSnap.exists()) {
          regData = regSnap.data() as AgentRegRecord;
          foundInFirestore = true;
        }
      } catch {
        // Fall back to localStorage registration map if Firestore is blocked by client
      }

      if (!regData) {
        try {
          const localMap = JSON.parse(
            window.localStorage.getItem('argus_agent_registrations') || '{}'
          ) as Record<string, AgentRegRecord>;
          if (localMap[code]) {
            regData = localMap[code];
          }
        } catch {
          // Ignore
        }
      }

      if (!regData) {
        setError('Invalid registration key. Generate one from the Agent Service simulator first.');
        setConnecting(false);
        return;
      }

      if (regData.status === 'claimed') {
        setError('This registration key has already been claimed (limit: 1 code per device).');
        setConnecting(false);
        return;
      }

      const appId = regData.applicationId || 'agent-service-simulator';
      const displayName = regData.deviceName || 'Agent Service Host';

      try {
        const localMap = JSON.parse(
          window.localStorage.getItem('argus_agent_registrations') || '{}'
        ) as Record<string, Record<string, unknown>>;
        if (localMap[code]) {
          localMap[code].status = 'claimed';
          window.localStorage.setItem('argus_agent_registrations', JSON.stringify(localMap));
        }
      } catch {
        // Ignore
      }

      if (foundInFirestore) {
        void updateDoc(regRef, {
          status: 'claimed',
          claimedByUid: user.uid,
          claimedAt: serverTimestamp(),
        }).catch(() => undefined);
      }

      await setDoc(
        doc(firestore, 'organizations', orgId, 'applications', appId),
        {
          orgId,
          applicationId: appId,
          displayName,
          applicationType: 'agent-service',
          connectionType: 'firestore_db',
          baseUrl: `${window.location.origin}/sim/agent`,
          registrationKey: code,
          deviceId: regData.deviceId || 'sim-agent-device',
          status: 'active',
          enabled: true,
          lastCheckedAt: new Date().toISOString(),
          lastResponseTimeMs: 9,
          lastError: null,
          capabilities: ['health', 'status', 'metrics', 'database', 'recovery'],
          recoveryCapabilities: defaultRecoveryCaps(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setSuccessMsg(`Registered "${displayName}" (${code}) and started live monitoring.`);
      setAgentRegKey('');
      setShowAddForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent registration failed');
    } finally {
      setConnecting(false);
    }
  };

  const toggleEnabled = async (app: SimApplicationRecord) => {
    const firestore = db;
    if (!firestore || !orgId || !canEdit) return;
    await updateDoc(doc(firestore, 'organizations', orgId, 'applications', app.id), {
      enabled: !app.enabled,
      status: !app.enabled ? 'active' : 'disabled',
      updatedAt: serverTimestamp(),
    });
  };

  const removeConnection = async (app: SimApplicationRecord) => {
    const firestore = db;
    if (!firestore || !orgId || !canEdit) return;
    await deleteDoc(doc(firestore, 'organizations', orgId, 'applications', app.id));
  };

  const activeCount = apps.filter((a) => a.enabled).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Connectivity & Discovery"
        title="Connected Applications"
        description="Connect infrastructure endpoints via API Key auto-detection or register simulated devices using the Agent Service key workflow."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="https://github.com/viswaas08/Argus-Sentinal/releases/latest"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3.5 py-2 text-xs font-semibold text-[#344B67] hover:bg-[#F5F7FA]"
            >
              <Download className="h-3.5 w-3.5" /> Argus Agent Standalone (GitHub)
            </a>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setShowAddForm((v) => !v);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Connection
              </button>
            )}
          </div>
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-4 py-3 text-xs text-[#C44747]">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 rounded-md border border-[#27845A]/30 bg-[#27845A]/10 px-4 py-3 text-xs text-[#27845A]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Asymmetric 8:4 top area when Add Connection is open */}
      {showAddForm && canEdit && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <SectionCard
            className="lg:col-span-8"
            title="Add New Connection"
            subtitle="Choose whether to authenticate an application endpoint via API Key or pair a simulated host via Agent Service."
          >
            <div className="mb-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setConnectionMode('api_key');
                  setError(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold transition ${
                  connectionMode === 'api_key'
                    ? 'border-[#344B67] bg-[#344B67] text-white'
                    : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#182230] hover:bg-[#E4E7EC]/50'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" /> Using API Key
              </button>
              <button
                type="button"
                onClick={() => {
                  setConnectionMode('agent_service');
                  setError(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold transition ${
                  connectionMode === 'agent_service'
                    ? 'border-[#344B67] bg-[#344B67] text-white'
                    : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#182230] hover:bg-[#E4E7EC]/50'
                }`}
              >
                <Server className="h-3.5 w-3.5" /> Using Agent Service
              </button>
            </div>

            {connectionMode === 'api_key' ? (
              <form onSubmit={handleAddByApiKey} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-[#667085]">
                    Website URL
                    <input
                      required
                      type="url"
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      placeholder="https://app.example.com"
                      className="mt-1.5 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230]"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#667085]">
                    API Key
                    <input
                      required
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste application API key"
                      className="mt-1.5 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 font-mono text-sm text-[#182230]"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={connecting}
                    className="rounded-md bg-[#344B67] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                  >
                    {connecting ? 'Connecting...' : 'Verify & Connect'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="rounded-md border border-[#E4E7EC] bg-white px-4 py-2 text-xs font-medium text-[#667085] hover:bg-[#F5F7FA]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleAddByAgentService} className="space-y-4">
                <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3.5 text-xs text-[#667085]">
                  <p className="font-semibold text-[#182230]">Agent Pairing Workflow</p>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                    <li>Open the simulated Agent Service console and click <strong>Register Device</strong>.</li>
                    <li>Copy the single-use registration key issued for that device (1 key per device).</li>
                    <li>Paste the key below to register the device and begin live monitoring.</li>
                  </ol>
                  <Link
                    to="/sim/agent"
                    target="_blank"
                    className="mt-2.5 inline-flex items-center gap-1.5 font-semibold text-[#344B67] hover:underline"
                  >
                    Open Agent Service Simulator <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>

                <label className="block text-xs font-medium text-[#667085]">
                  Device Registration Key
                  <input
                    required
                    value={agentRegKey}
                    onChange={(e) => setAgentRegKey(e.target.value)}
                    placeholder="ARGUS-REG-XXXX-YYYY"
                    className="mt-1.5 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 font-mono text-sm uppercase text-[#182230]"
                  />
                </label>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={connecting}
                    className="rounded-md bg-[#344B67] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                  >
                    {connecting ? 'Registering...' : 'Register & Start Monitoring'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="rounded-md border border-[#E4E7EC] bg-white px-4 py-2 text-xs font-medium text-[#667085] hover:bg-[#F5F7FA]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </SectionCard>

          <SectionCard
            className="lg:col-span-4"
            title="Simulator Consoles & Summary"
            subtitle="Open a simulated source to copy its key or pair an agent"
          >
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2">
                <span className="text-[#667085]">Active Connections</span>
                <span className="font-display text-sm font-bold tabular-nums text-[#27845A]">
                  {activeCount} / {apps.length}
                </span>
              </div>
              <div className="space-y-1.5 pt-1">
                {[
                  { label: 'KernelWatch (Linux)', to: '/sim/kernelwatch' },
                  { label: 'Windows Health', to: '/sim/windows-health' },
                  { label: 'InfraPulse Fleet', to: '/sim/infrapulse' },
                  { label: 'Agent Service', to: '/sim/agent' },
                ].map((sim) => (
                  <a
                    key={sim.to}
                    href={sim.to}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 font-medium text-[#344B67] hover:bg-[#E4E7EC]/60"
                  >
                    <span>{sim.label}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ))}
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {apps.length === 0 ? (
        <EmptyState
          title="No connected applications yet"
          description="Use Add Connection above to connect an endpoint via API Key or pair a simulated host via Agent Service."
          action={
            canEdit && !showAddForm ? (
              <button
                type="button"
                onClick={() => setShowAddForm(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Connection
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {apps.map((app) => (
            <div
              key={app.id}
              className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#182230]">
                    <Globe className="h-4 w-4 text-[#54799F]" />
                    {app.displayName}
                  </h3>
                  <p className="mt-1 font-mono text-[11px] text-[#667085] break-all">
                    {app.baseUrl}
                  </p>
                </div>
                <StatusIndicator
                  tone={app.enabled ? 'healthy' : 'neutral'}
                  label={app.enabled ? 'Connected' : 'Paused'}
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#667085]">
                <span>ID: {app.applicationId}</span>
                <span>Type: {app.applicationType}</span>
                {typeof app.lastResponseTimeMs === 'number' && (
                  <span>Latency: {app.lastResponseTimeMs} ms</span>
                )}
              </div>

              {canEdit && (
                <div className="flex items-center gap-2 border-t border-[#E4E7EC] pt-3">
                  <button
                    type="button"
                    onClick={() => toggleEnabled(app)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1 text-xs font-medium text-[#182230] hover:bg-[#E4E7EC]/60"
                  >
                    <RefreshCw className="h-3 w-3" /> {app.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeConnection(app)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#C44747]/30 px-2.5 py-1 text-xs font-medium text-[#C44747] hover:bg-[#C44747]/10"
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
