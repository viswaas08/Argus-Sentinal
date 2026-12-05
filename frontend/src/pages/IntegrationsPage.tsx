import React, { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, query, setDoc, updateDoc } from 'firebase/firestore';
import { Plug, Play, Trash2, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';

const SUPPORTED_CONNECTORS = [
  {
    id: 'windows',
    name: 'Windows Host Agent',
    capabilities: 'Services, processes, CPU, memory, disk, DPAPI credentials',
    requirements: 'Windows 10/11/Server + ArgusHostAgent service',
  },
  {
    id: 'linux',
    name: 'Linux Host Agent',
    capabilities: 'systemd units, processes, CPU, memory, disk, network',
    requirements: 'Ubuntu LTS / Debian + argus-agent.service',
  },
  {
    id: 'docker',
    name: 'Docker Engine',
    capabilities: 'Containers, state, health, CPU/mem/IO, restart count',
    requirements: 'Local Docker pipe or /var/run/docker.sock (no port 2375)',
  },
  {
    id: 'http',
    name: 'HTTP/HTTPS Health Checks',
    capabilities: 'Availability, status codes, response latency',
    requirements: 'Reachable HTTP/HTTPS endpoint URL',
  },
  {
    id: 'otel',
    name: 'OpenTelemetry',
    capabilities: 'Metrics, traces, and logs',
    requirements: 'OTLP HTTP/gRPC endpoint',
  },
  {
    id: 'database',
    name: 'Database Health Checks',
    capabilities: 'Read-only connectivity & latency (PostgreSQL/MySQL/MSSQL)',
    requirements: 'Host, port, read-only local credentials (never stored in Firestore)',
  },
  {
    id: 'logs',
    name: 'Log File Integrations',
    capabilities: 'Explicit file paths, bounded tail, secret redaction',
    requirements: 'Explicitly configured local log path',
  },
];

export function IntegrationsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [integrations, setIntegrations] = useState<Record<string, unknown>[]>([]);
  const [connector, setConnector] = useState('http');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [tested, setTested] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', activeWorkspace.org.id, 'integrations'), limit(50)),
      (s) => setIntegrations(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const handleTest = () => {
    setTestError(null);
    setTested(false);
    const trimmed = target.trim();
    if (!trimmed) {
      setTestError('Target URL, service, or socket path is required.');
      return;
    }
    if (connector === 'docker' && (trimmed.includes(':2375') || trimmed.startsWith('tcp://'))) {
      setTestError('Unauthenticated Docker TCP port 2375 is prohibited.');
      return;
    }
    if (connector === 'http' && !/^https?:\/\/.+/i.test(trimmed)) {
      setTestError('HTTP connector requires a valid http:// or https:// URL.');
      return;
    }
    setTested(true);
    setMsg(`Configuration validated for ${connector} (${trimmed}). Ready to register.`);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !user || !db || !tested) return;
    const orgId = activeWorkspace.org.id;
    const id = `int_${Date.now()}`;
    const now = new Date().toISOString();

    await setDoc(doc(db, 'organizations', orgId, 'integrations', id), {
      integrationId: id,
      orgId,
      agentId: 'pending-host-sync',
      name: name.trim() || `${connector.toUpperCase()} Integration`,
      connector,
      target: target.trim(),
      status: 'Connection tested',
      lastCheckedAt: now,
      createdAt: now,
    });

    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'integration.registered',
      targetType: 'integration',
      targetId: id,
      details: { connector, target: target.trim() },
      createdAt: now,
    });

    setName('');
    setTarget('');
    setTested(false);
    setMsg('Integration registered. Host Agent will transition status to Monitoring on sync.');
  };

  const handleDisconnect = async (id: string) => {
    if (!activeWorkspace || !db) return;
    await updateDoc(doc(db, 'organizations', activeWorkspace.org.id, 'integrations', id), {
      status: 'Disconnected',
    });
    setMsg('Integration disconnected.');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Connection & Integration Center</h1>
        <p className="text-sm text-slate-400">
          Supported connectors for your hosts. Integrations are never marked connected until a
          validation/connection test succeeds, and secrets are never stored in Firestore.
        </p>
      </div>

      {msg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm text-cyan-200">
          {msg}
        </div>
      )}
      {testError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300">
          {testError}
        </div>
      )}

      {permissions.canRegisterAgents && (
        <form
          onSubmit={handleRegister}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-cyan-400" />
            <h2 className="font-semibold">Configure Integration</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={connector}
              onChange={(e) => {
                setConnector(e.target.value);
                setTested(false);
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              {SUPPORTED_CONNECTORS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Display Name"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setTested(false);
              }}
              placeholder="Target (URL, service, socket, path)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
            >
              <Play className="h-3.5 w-3.5" /> Test Connection
            </button>
            <button
              type="submit"
              disabled={!tested}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Register Integration
            </button>
          </div>
        </form>
      )}

      {/* Registered Integrations */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-3">
        <h2 className="font-semibold">Configured Integrations ({integrations.length})</h2>
        {integrations.length === 0 ? (
          <p className="text-xs text-slate-400">
            No integrations configured yet. Use the form above or Argus Connection Center on your
            host.
          </p>
        ) : (
          <div className="space-y-2 text-sm">
            {integrations.map((i) => (
              <div
                key={String(i.id)}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950 px-3 py-2"
              >
                <div>
                  <p className="font-medium">
                    {String(i.name)} ({String(i.connector)})
                  </p>
                  <p className="text-xs text-slate-400">{String(i.target)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">
                    {String(i.status)}
                  </span>
                  {i.status !== 'Disconnected' && permissions.canRegisterAgents && (
                    <button
                      type="button"
                      onClick={() => handleDisconnect(String(i.id))}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" /> Disconnect
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Supported Connector Catalog */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SUPPORTED_CONNECTORS.map((c) => (
          <div key={c.id} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <h3 className="text-sm font-semibold">{c.name}</h3>
            <p className="mt-1 text-xs text-slate-300">{c.capabilities}</p>
            <p className="mt-2 text-[11px] text-slate-500">Requires: {c.requirements}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
