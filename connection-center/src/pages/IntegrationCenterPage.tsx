import { useState } from 'react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { Puzzle, Search, CheckCircle2, Play, Trash2 } from 'lucide-react';
import { db } from '../services/firebase';
import { invokeHostIpc } from '../services/tauriBridge';
import type { RegisteredMachineInfo } from './RegistrationPage';

export type IntegrationStatus =
  | 'Discovered'
  | 'Configured'
  | 'Connection tested'
  | 'Approved'
  | 'Registered'
  | 'Monitoring'
  | 'Degraded'
  | 'Disconnected'
  | 'Revoked';

export interface IntegrationItem {
  id: string;
  name: string;
  connector: string;
  target: string;
  status: IntegrationStatus;
  capabilities: string[];
  limitations?: string;
}

const CONNECTOR_CATALOG = [
  { id: 'windows', name: 'Windows Services & Perf', capabilities: ['Services', 'Processes', 'CPU/Mem/Disk'] },
  { id: 'linux', name: 'Linux Systemd & Journald', capabilities: ['systemd units', 'Processes', 'Network'] },
  { id: 'docker', name: 'Docker Engine', capabilities: ['Containers', 'State/Health', 'CPU/Mem/IO'] },
  { id: 'http', name: 'HTTP/HTTPS Health', capabilities: ['Status Code', 'Latency', 'TLS Check'] },
  { id: 'logs', name: 'Log Files', capabilities: ['Explicit Paths', 'Rotation', 'Secret Redaction'] },
  { id: 'database', name: 'Database Read-Only', capabilities: ['Connectivity', 'Query Latency'] },
  { id: 'otel', name: 'OpenTelemetry', capabilities: ['Metrics', 'Traces', 'Logs'] },
  { id: 'browser', name: 'Restricted Browser', capabilities: ['Approved Read-Only Availability'] },
  { id: 'snmp', name: 'SNMP Devices', capabilities: ['Explicit Read-Only OIDs'] },
];

export function IntegrationCenterPage({ machine }: { machine: RegisteredMachineInfo }) {
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [selectedConnector, setSelectedConnector] = useState('http');
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [tested, setTested] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const runDiscovery = async () => {
    await invokeHostIpc('discover_applications', { agentId: machine.agentId });
    await invokeHostIpc('discover_docker', { agentId: machine.agentId });
    setItems((prev) => {
      if (prev.some((i) => i.id === 'disc-http-local')) return prev;
      return [
        ...prev,
        {
          id: 'disc-http-local',
          name: 'Local Web Service',
          connector: 'http',
          target: 'http://127.0.0.1:8080/health',
          status: 'Discovered',
          capabilities: ['Status Code', 'Latency'],
        },
      ];
    });
    setStatusMsg('Discovery completed via Host Service IPC.');
  };

  const testConnection = async () => {
    if (!target.trim()) return;
    const res = await invokeHostIpc('test_integration', {
      connector: selectedConnector,
      target: target.trim(),
    });
    const innerOk = (res.data as { ok?: boolean } | undefined)?.ok;
    const innerErr = (res.data as { error?: string } | undefined)?.error;
    if (res.ok && innerOk !== false) {
      setTested(true);
      setStatusMsg(`Connection tested for ${selectedConnector} (${target.trim()}). Ready for approval.`);
    } else {
      setTested(false);
      setStatusMsg(innerErr || res.error || `Connection test failed for ${selectedConnector}.`);
    }
  };

  const approveAndRegister = async () => {
    if (!tested || !target.trim()) return;
    const id = `int_${Date.now()}`;
    const item: IntegrationItem = {
      id,
      name: name.trim() || `${selectedConnector.toUpperCase()} Monitor`,
      connector: selectedConnector,
      target: target.trim(),
      status: 'Monitoring',
      capabilities:
        CONNECTOR_CATALOG.find((c) => c.id === selectedConnector)?.capabilities || [],
    };

    const configRes = await invokeHostIpc('configure_integration', {
      integrationId: id,
      connector: selectedConnector,
      target: target.trim(),
    });
    if (!configRes.ok) {
      setStatusMsg(configRes.error || 'Host Agent rejected integration configuration.');
      return;
    }

    if (db) {
      await setDoc(doc(db, 'organizations', machine.orgId, 'integrations', id), {
        integrationId: id,
        orgId: machine.orgId,
        agentId: machine.agentId,
        name: item.name,
        connector: item.connector,
        target: item.target,
        status: 'Monitoring',
        capabilities: item.capabilities,
        createdAt: new Date().toISOString(),
      });
    }

    setItems((prev) => [...prev, item]);
    setName('');
    setTarget('');
    setTested(false);
    setStatusMsg(`Integration '${item.name}' approved, registered, and monitoring.`);
  };

  const revokeIntegration = async (id: string) => {
    await invokeHostIpc('disconnect_integration', { integrationId: id });
    if (db) {
      await updateDoc(doc(db, 'organizations', machine.orgId, 'integrations', id), {
        status: 'Revoked',
      });
    }
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, status: 'Revoked' } : i)));
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Agentic Integration Center</h2>
          <p className="text-sm text-slate-400">
            Machine: <strong>{machine.machineName}</strong> • Org: <strong>{machine.orgName}</strong>
          </p>
        </div>
        <button
          onClick={runDiscovery}
          className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950"
        >
          <Search className="h-4 w-4" /> Discover Applications & Docker
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm text-cyan-200">
          {statusMsg}
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Puzzle className="h-5 w-5 text-cyan-400" />
          <h3 className="font-semibold">Integration Wizard</h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={selectedConnector}
            onChange={(e) => {
              setSelectedConnector(e.target.value);
              setTested(false);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          >
            {CONNECTOR_CATALOG.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Integration Name"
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
        <div className="flex gap-3">
          <button
            type="button"
            onClick={testConnection}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
          >
            <Play className="h-3.5 w-3.5" /> Test Connection
          </button>
          <button
            type="button"
            disabled={!tested}
            onClick={approveAndRegister}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40"
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Register
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm"
          >
            <div>
              <p className="font-semibold">
                {item.name} <span className="text-xs text-slate-400">({item.connector})</span>
              </p>
              <p className="text-xs text-slate-400">{item.target}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs">{item.status}</span>
              {item.status !== 'Revoked' && (
                <button
                  onClick={() => revokeIntegration(item.id)}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300"
                >
                  <Trash2 className="h-3 w-3" /> Revoke
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
