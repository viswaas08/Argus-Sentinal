import React, { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  Activity,
  CheckCircle2,
  Copy,
  Cpu,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';

interface RuntimeRecord {
  id: string;
  label?: string;
  os?: string;
  architecture?: string;
  version?: string;
  status?: string;
  deploymentMode?: string;
  lastHeartbeatAt?: { toDate?: () => Date } | null;
  lastSyncAt?: { toDate?: () => Date } | null;
  adaptationLabsStatus?: string;
  queueDepth?: number;
  workers?: Record<string, string>;
}

interface RuntimeSession {
  id: string;
  runtimeId: string;
  label: string;
  os: string;
  architecture: string;
  status: 'pending' | 'claimed' | 'revoked' | 'expired';
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomSecret(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function RuntimePage() {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;
  const canManage = activeWorkspace?.role === 'owner' || activeWorkspace?.role === 'admin';

  const [runtimes, setRuntimes] = useState<RuntimeRecord[]>([]);
  const [sessions, setSessions] = useState<RuntimeSession[]>([]);
  const [label, setLabel] = useState('Primary Local Runtime');
  const [osChoice, setOsChoice] = useState<'windows' | 'linux'>('windows');
  const [archChoice, setArchChoice] = useState<'x64' | 'arm64'>('x64');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [issuedSession, setIssuedSession] = useState<{
    token: string;
    sessionId: string;
    runtimeId: string;
    os: 'windows' | 'linux';
  } | null>(null);
  const [localHealth, setLocalHealth] = useState<Record<string, unknown> | null>(null);
  const [localHealthError, setLocalHealthError] = useState<string | null>(null);
  const [checkingLocal, setCheckingLocal] = useState(false);

  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    const unsubRuntimes = onSnapshot(
      collection(firestore, 'organizations', orgId, 'runtimes'),
      (snap) => {
        setRuntimes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RuntimeRecord));
      },
      (err) => setError(err.message)
    );
    const unsubSessions = onSnapshot(
      query(
        collection(firestore, 'organizations', orgId, 'runtime_enrollment_sessions'),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        setSessions(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RuntimeSession));
      },
      () => undefined
    );
    return () => {
      unsubRuntimes();
      unsubSessions();
    };
  }, [orgId]);

  const handleCreateRuntimeSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const firestore = db;
    if (!firestore || !orgId || !user || !canManage) return;
    setError(null);
    setCreating(true);
    try {
      const runtimeId = `rt-${crypto.randomUUID().slice(0, 8)}`;
      const rawToken = randomSecret(24);
      const tokenHash = await sha256Hex(rawToken);
      const expiresAt = Timestamp.fromDate(new Date(Date.now() + 10 * 60 * 1000));

      const { setDoc } = await import('firebase/firestore');
      await setDoc(doc(firestore, 'organizations', orgId, 'runtimes', runtimeId), {
        orgId,
        runtimeId,
        label: label.trim() || 'Primary Local Runtime',
        os: osChoice,
        architecture: archChoice,
        deploymentMode: 'local_service',
        status: 'enrollment_pending',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });

      const sessionRef = await addDoc(
        collection(firestore, 'organizations', orgId, 'runtime_enrollment_sessions'),
        {
          orgId,
          runtimeId,
          label: label.trim() || 'Primary Local Runtime',
          os: osChoice,
          architecture: archChoice,
          tokenHash,
          status: 'pending',
          expiresAt,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        }
      );

      setIssuedSession({
        token: rawToken,
        sessionId: sessionRef.id,
        runtimeId,
        os: osChoice,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create runtime session.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    const firestore = db;
    if (!firestore || !orgId || !canManage) return;
    await updateDoc(doc(firestore, 'organizations', orgId, 'runtime_enrollment_sessions', sessionId), {
      status: 'revoked',
      revokedAt: serverTimestamp(),
    });
    if (issuedSession?.sessionId === sessionId) {
      setIssuedSession(null);
    }
  };

  const checkLocalLoopbackRuntime = async () => {
    if (!user) return;
    setCheckingLocal(true);
    setLocalHealthError(null);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('http://127.0.0.1:8787/api/runtime/health', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) {
        throw new Error(`Local runtime returned HTTP ${resp.status}`);
      }
      const data = await resp.json();
      setLocalHealth(data);
    } catch (err) {
      setLocalHealth(null);
      setLocalHealthError(
        err instanceof Error
          ? err.message
          : 'Local runtime is not reachable on http://127.0.0.1:8787 from this browser.'
      );
    } finally {
      setCheckingLocal(false);
    }
  };

  const enrollmentCommand = issuedSession
    ? issuedSession.os === 'windows'
      ? `$payload = '{"token":"${issuedSession.token}","enrollmentId":"${issuedSession.sessionId}","orgId":"${orgId}","runtimeId":"${issuedSession.runtimeId}"}'\n$payload | & "C:\\Program Files\\Argus Sentinel\\Runtime\\install-runtime.ps1" -EnrollStdin`
      : `printf '%s' '{"token":"${issuedSession.token}","enrollmentId":"${issuedSession.sessionId}","orgId":"${orgId}","runtimeId":"${issuedSession.runtimeId}"}' | sudo /opt/argus-sentinel/runtime/install-runtime.sh --enroll-stdin`
    : '';

  const copyCmd = async () => {
    if (!enrollmentCommand) return;
    await navigator.clipboard.writeText(enrollmentCommand);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Central Local Runtime</h1>
          <p className="mt-1 text-sm text-slate-400">
            Install and monitor <code className="text-cyan-300">argus_runtime</code> as a managed
            Windows Service (<code>ArgusRuntime</code>) or Linux <code>systemd</code> service. No Cloud Run
            deployment is required.
          </p>
        </div>
        <button
          onClick={checkLocalLoopbackRuntime}
          disabled={checkingLocal}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingLocal ? 'animate-spin' : ''}`} />
          Probe Local Loopback (127.0.0.1:8787)
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {localHealth && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Local Runtime Reachable on 127.0.0.1:8787 (deploymentMode: {String(localHealth.deploymentMode)})
          </div>
          <pre className="mt-2 overflow-x-auto text-xs text-slate-300">
            {JSON.stringify(localHealth, null, 2)}
          </pre>
        </div>
      )}

      {localHealthError && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">
          Loopback probe: {localHealthError}. If your central runtime runs on another always-on host, status is
          reported via outbound Firestore heartbeats below.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleCreateRuntimeSession}
          className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <KeyRound className="h-4 w-4 text-cyan-400" />
            Set Up Central Runtime (One-Time Stdin Enrollment)
          </div>
          <p className="text-xs text-slate-400">
            Generates a 10-minute, single-use enrollment token. Only the SHA-256 hash is persisted in Firestore;
            your AdaptationLabs API key and Firebase credentials stay exclusively on the local runtime machine.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-3">
              <span className="text-xs text-slate-400">Runtime Label</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                placeholder="HQ Always-On Runtime"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Operating System</span>
              <select
                value={osChoice}
                onChange={(e) => setOsChoice(e.target.value as 'windows' | 'linux')}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="windows">Windows Service (ArgusRuntime)</option>
                <option value="linux">Linux systemd (argus-runtime.service)</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Architecture</span>
              <select
                value={archChoice}
                onChange={(e) => setArchChoice(e.target.value as 'x64' | 'arm64')}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="x64">x64 (amd64)</option>
                <option value="arm64">arm64</option>
              </select>
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={!canManage || creating}
                className="w-full rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {creating ? 'Generating...' : 'Generate Session'}
              </button>
            </div>
          </div>

          {issuedSession && (
            <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-cyan-300">
                  One-time stdin command (shown once, expires in 10 min)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={copyCmd}
                    className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <Copy className="h-3 w-3" />
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(issuedSession.sessionId)}
                    className="inline-flex items-center gap-1 rounded bg-rose-950/70 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-900"
                  >
                    <XCircle className="h-3 w-3" />
                    Revoke
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-xs text-emerald-300">
                {enrollmentCommand}
              </pre>
            </div>
          )}
        </form>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Local Runtime Architecture & Cost Boundaries
          </div>
          <ul className="space-y-2 text-xs text-slate-300">
            <li className="flex items-start gap-2">
              <Server className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span>
                <strong>Local Compute Only:</strong> All four agents (Prediction, Detection, Recovery,
                Verification), Scikit-learn ML, and the API Gateway run on your designated always-on machine.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span>
                <strong>Service Isolation:</strong> Separate from individual Host Agents (
                <code>ArgusHostAgent</code>). If the local runtime is offline, Host Agents buffer telemetry in
                bounded SQLite queues until sync resumes.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span>
                <strong>Billing Transparency:</strong> Firebase Auth/Firestore usage and external AdaptationLabs
                API calls depend on your Firebase plan and AdaptationLabs tier; no Cloud Run compute charges apply.
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <Cpu className="h-4 w-4 text-cyan-400" />
          Registered Central Runtimes ({runtimes.length})
        </div>
        {runtimes.length === 0 ? (
          <p className="text-xs text-slate-400">
            No central runtime registered for this organization yet. Generate a session above to enroll one.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Runtime</th>
                  <th className="py-2 pr-4">Platform</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">AdaptationLabs</th>
                  <th className="py-2 pr-4">Queue Depth</th>
                  <th className="py-2">Last Heartbeat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {runtimes.map((rt) => (
                  <tr key={rt.id}>
                    <td className="py-2.5 pr-4 font-medium">{rt.label || rt.id}</td>
                    <td className="py-2.5 pr-4">
                      {rt.os || 'unknown'} / {rt.architecture || 'x64'}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase">
                        {rt.status || 'unknown'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">{rt.adaptationLabsStatus || 'not_reported'}</td>
                    <td className="py-2.5 pr-4">{rt.queueDepth ?? 0}</td>
                    <td className="py-2.5 text-slate-400">
                      {rt.lastHeartbeatAt?.toDate ? rt.lastHeartbeatAt.toDate().toLocaleString() : 'Never'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {sessions.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">Pending & Recent Enrollment Sessions</h2>
          <div className="space-y-2 text-xs">
            {sessions.slice(0, 5).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <div>
                  <span className="font-medium text-slate-200">{s.label}</span>{' '}
                  <span className="text-slate-400">
                    ({s.os}/{s.architecture}) — {s.status}
                  </span>
                </div>
                {s.status === 'pending' && canManage && (
                  <button
                    onClick={() => handleRevokeSession(s.id)}
                    className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-300 hover:bg-rose-950/60"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
