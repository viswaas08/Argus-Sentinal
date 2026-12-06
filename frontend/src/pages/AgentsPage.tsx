import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, setDoc, updateDoc } from 'firebase/firestore';
import { Cpu, Plus, ShieldOff, Copy, Check } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';
import { LatestReleaseTile } from '../components/LatestReleaseTile';

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateEnrollmentToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `SNT1.${hex}`;
}

export function AgentsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [osType, setOsType] = useState<'windows' | 'linux'>('windows');
  const [machineType, setMachineType] = useState<'server' | 'workstation'>('server');
  const [profile, setProfile] = useState<'standard' | 'minimal'>('standard');
  const [description, setDescription] = useState('');
  const [issuedCode, setIssuedCode] = useState<{
    token: string;
    enrollmentId: string;
    orgId: string;
    agentId: string;
    profile: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    const q = query(collection(db, 'organizations', orgId, 'agents'));
    const unsub = onSnapshot(q, (snap) => {
      setAgents(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !user || !db) return;

    const orgId = activeWorkspace.org.id;
    const agentId = `ag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const enrollmentId = `enr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const rawToken = generateEnrollmentToken();
    const tokenHash = await sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    await setDoc(doc(db, 'organizations', orgId, 'agents', agentId), {
      agentId,
      orgId,
      name: name.trim(),
      os: osType,
      machineType,
      monitoringProfile: profile,
      description: description.trim(),
      status: 'pending',
      boundUid: null,
      createdAt: now.toISOString(),
      createdByUid: user.uid,
    });

    await setDoc(doc(db, 'organizations', orgId, 'enrollments', enrollmentId), {
      enrollmentId,
      orgId,
      agentId,
      tokenHash,
      status: 'pending',
      createdAt: now.toISOString(),
      expiresAt,
      createdByUid: user.uid,
    });

    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'agent.enrollment_created',
      targetType: 'agent',
      targetId: agentId,
      details: { os: osType, machineType, profile },
      createdAt: now.toISOString(),
    });

    setIssuedCode({ token: rawToken, enrollmentId, orgId, agentId, profile });
    setName('');
    setDescription('');
    setShowAdd(false);
  };

  const handleRevoke = async (agentId: string) => {
    if (!activeWorkspace || !user || !db) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'organizations', orgId, 'agents', agentId), {
      status: 'revoked',
      revokedAt: now,
      revokedByUid: user.uid,
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'agent.revoked',
      targetType: 'agent',
      targetId: agentId,
      details: {},
      createdAt: now,
    });
    try {
      const idToken = await user.getIdToken();
      await fetch('http://127.0.0.1:8787/api/enrollment/revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, agentId }),
      });
    } catch {
      // Local runtime may run on another host; Firestore revocation state remains authoritative
    }
  };

  const handleRotateCredential = async (agentId: string, currentVersion: number) => {
    if (!activeWorkspace || !user || !db) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    const nextVersion = (currentVersion || 1) + 1;
    await updateDoc(doc(db, 'organizations', orgId, 'agents', agentId), {
      credentialVersion: nextVersion,
      credentialRotatedAt: now,
      credentialRotatedByUid: user.uid,
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: 'agent.credential_rotated',
      targetType: 'agent',
      targetId: agentId,
      details: { credentialVersion: nextVersion },
      createdAt: now,
    });
    try {
      const idToken = await user.getIdToken();
      await fetch('http://127.0.0.1:8787/api/enrollment/rotate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, agentId }),
      });
    } catch {
      // Best-effort sync to local loopback runtime
    }
  };

  const handleToggleDisable = async (agentId: string, currentStatus: string) => {
    if (!activeWorkspace || !user || !db) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    const nextStatus = currentStatus === 'disabled' ? 'active' : 'disabled';
    await updateDoc(doc(db, 'organizations', orgId, 'agents', agentId), {
      status: nextStatus,
      updatedAt: now,
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: nextStatus === 'disabled' ? 'agent.disabled' : 'agent.enabled',
      targetType: 'agent',
      targetId: agentId,
      details: {},
      createdAt: now,
    });
  };

  const copyToken = () => {
    if (!issuedCode) return;
    navigator.clipboard.writeText(issuedCode.token);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const revokeEnrollmentSession = async () => {
    if (!issuedCode || !db) return;
    await updateDoc(
      doc(db, 'organizations', issuedCode.orgId, 'enrollments', issuedCode.enrollmentId),
      { status: 'revoked', revokedAt: new Date().toISOString() }
    );
    setIssuedCode(null);
  };

  const enrollmentStdinJson = issuedCode
    ? JSON.stringify({
        token: issuedCode.token,
        orgId: issuedCode.orgId,
        enrollmentId: issuedCode.enrollmentId,
        projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
        profile: issuedCode.profile,
      })
    : '';

  const copyCommand = (cmd: string) => {
    navigator.clipboard.writeText(cmd);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  return (
    <div className="space-y-6">
      <LatestReleaseTile />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Agent Management</h1>
          <p className="text-sm text-slate-400">
            Register, enroll, monitor heartbeats, and revoke Host Agents in{' '}
            {activeWorkspace?.org.name}.
          </p>
        </div>
        {permissions.canRegisterAgents && (
          <button
            onClick={() => setShowAdd(!showAdd)}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-4 w-4" /> Add Agent
          </button>
        )}
      </div>

      {issuedCode && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-5">
          <h2 className="font-semibold text-emerald-300">
            Single-Use Enrollment Code Generated (Expires in 10 minutes)
          </h2>
          <p className="mt-1 text-xs text-slate-300">
            Copy this token now. Only its SHA-256 hash is stored in Firestore.
          </p>
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-slate-950 p-3 font-mono text-xs">
            <span className="flex-1 break-all">{issuedCode.token}</span>
            <button onClick={copyToken} className="rounded p-1 hover:bg-slate-800">
              {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-4 grid gap-3 text-xs text-slate-300 sm:grid-cols-2">
            <div className="rounded-lg bg-slate-950/70 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-cyan-300">Windows (PowerShell Admin + stdin)</p>
                <button
                  type="button"
                  onClick={() =>
                    copyCommand(
                      `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\installers\\windows\\install-argus.ps1 -LocalBinaryPath .\\argus-agent.exe; '${enrollmentStdinJson}' | & "C:\\Program Files\\ArgusSentinel\\argus-agent.exe" --enroll-stdin`
                    )
                  }
                  className="rounded border border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-800"
                >
                  {copiedCmd ? 'Copied' : 'Copy'}
                </button>
              </div>
              <code className="block break-all text-[11px] text-slate-400">
                {`powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\installers\\windows\\install-argus.ps1 -LocalBinaryPath .\\argus-agent.exe; '${enrollmentStdinJson}' | & "C:\\Program Files\\ArgusSentinel\\argus-agent.exe" --enroll-stdin`}
              </code>
            </div>
            <div className="rounded-lg bg-slate-950/70 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-cyan-300">Linux (systemd + stdin)</p>
                <button
                  type="button"
                  onClick={() =>
                    copyCommand(
                      `sudo bash install-argus.sh --local-binary ./argus-agent && printf '%s' '${enrollmentStdinJson}' | sudo -u argus /opt/argus-agent/argus-agent --enroll-stdin`
                    )
                  }
                  className="rounded border border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-800"
                >
                  Copy
                </button>
              </div>
              <code className="block break-all text-[11px] text-slate-400">
                {`sudo bash install-argus.sh --local-binary ./argus-agent && printf '%s' '${enrollmentStdinJson}' | sudo -u argus /opt/argus-agent/argus-agent --enroll-stdin`}
              </code>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={revokeEnrollmentSession}
              className="rounded border border-rose-500/40 px-3 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
            >
              Revoke Pending Session
            </button>
          </div>
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddAgent}
          className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 sm:grid-cols-2"
        >
          <div>
            <label className="block text-xs text-slate-400">Agent Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="prod-web-01"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400">Operating System</label>
            <select
              value={osType}
              onChange={(e) => setOsType(e.target.value as 'windows' | 'linux')}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="windows">Windows 10 / 11 / Server</option>
              <option value="linux">Ubuntu LTS / Debian Stable</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400">Machine Type</label>
            <select
              value={machineType}
              onChange={(e) => setMachineType(e.target.value as 'server' | 'workstation')}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="server">Server</option>
              <option value="workstation">Workstation</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400">Monitoring Profile</label>
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as 'standard' | 'minimal')}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="standard">Standard (15s CPU/Mem)</option>
              <option value="minimal">Minimal Spark (60s)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400">Description (optional)</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950"
            >
              Generate Enrollment Code
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">OS</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Heartbeat</th>
              <th className="px-4 py-3">Version</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {agents.map((a) => {
              const derived = deriveAgentStatus(
                a.status as string | undefined,
                a.lastHeartbeat as string | undefined
              );
              return (
                <tr key={String(a.id)}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium">
                      <Cpu className="h-4 w-4 text-cyan-400" />
                      {String(a.name || a.hostname || a.id)}
                    </div>
                  </td>
                  <td className="px-4 py-3">{String(a.os || '—')}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        derived === 'online'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : derived === 'revoked'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {derived}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {String(a.lastHeartbeat || 'Never')}
                  </td>
                  <td className="px-4 py-3 text-xs">{String(a.agentVersion || '—')}</td>
                  <td className="px-4 py-3">
                    {permissions.canRevokeAgents && derived !== 'revoked' && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => handleRotateCredential(String(a.id), Number(a.credentialVersion || 1))}
                          className="rounded border border-cyan-500/40 px-2 py-1 text-xs text-cyan-300 hover:bg-cyan-500/10"
                        >
                          Rotate Key (v{Number(a.credentialVersion || 1)})
                        </button>
                        <button
                          onClick={() => handleToggleDisable(String(a.id), String(a.status || ''))}
                          className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-300 hover:bg-amber-500/10"
                        >
                          {String(a.status || '') === 'disabled' ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          onClick={() => handleRevoke(String(a.id))}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                        >
                          <ShieldOff className="h-3 w-3" /> Revoke
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {agents.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No host agents registered in this workspace yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
