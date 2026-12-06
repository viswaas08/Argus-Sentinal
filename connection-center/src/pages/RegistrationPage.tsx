import React, { useState } from 'react';
import { collection, collectionGroup, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { KeyRound, CheckCircle2, Building2 } from 'lucide-react';
import { auth, db, firebaseClientConfig, isFirebaseConfigured, signInEmail, signInGoogle } from '../services/firebase';
import { invokeHostIpc, type SystemInfo } from '../services/tauriBridge';

export type MachineEnvironment = 'Development' | 'Testing' | 'Staging' | 'Production';

export interface RegisteredMachineInfo {
  orgId: string;
  orgName: string;
  agentId: string;
  machineName: string;
  environment: MachineEnvironment;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function RegistrationPage({
  systemInfo,
  onRegistered,
}: {
  systemInfo: SystemInfo | null;
  onRegistered: (info: RegisteredMachineInfo) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signedInUid, setSignedInUid] = useState<string | null>(auth?.currentUser?.uid || null);
  const [orgs, setOrgs] = useState<{ id: string; name: string; role: string }[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [machineName, setMachineName] = useState(systemInfo?.hostname || 'workstation-01');
  const [environment, setEnvironment] = useState<MachineEnvironment>('Production');
  const [doneInfo, setDoneInfo] = useState<RegisteredMachineInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAuthorizedOrgs = async (uid: string) => {
    if (!db) return;
    const snap = await getDocs(
      query(collectionGroup(db, 'members'), where('uid', '==', uid), where('status', '==', 'active'))
    );
    const list: { id: string; name: string; role: string }[] = [];
    for (const d of snap.docs) {
      const m = d.data();
      const orgSnap = await getDoc(doc(db, 'organizations', m.orgId));
      if (orgSnap.exists()) {
        list.push({ id: m.orgId, name: orgSnap.data().name, role: m.role });
      }
    }
    setOrgs(list);
    if (list.length > 0) setSelectedOrgId(list[0].id);
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const cred = await signInEmail(email, password);
      setSignedInUid(cred.user.uid);
      await loadAuthorizedOrgs(cred.user.uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setBusy(true);
    try {
      const cred = await signInGoogle();
      setSignedInUid(cred.user.uid);
      await loadAuthorizedOrgs(cred.user.uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signedInUid || !selectedOrgId || !db) return;
    setError(null);
    setBusy(true);
    try {
      const now = new Date();
      const agentId = `ag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const enrollmentId = `enr_${Date.now()}`;
      const rawBytes = new Uint8Array(24);
      crypto.getRandomValues(rawBytes);
      const rawToken = `SNT1.${Array.from(rawBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')}`;
      const tokenHash = await sha256Hex(rawToken);

      await setDoc(doc(db, 'organizations', selectedOrgId, 'agents', agentId), {
        agentId,
        orgId: selectedOrgId,
        name: machineName.trim(),
        hostname: systemInfo?.hostname || machineName.trim(),
        os: systemInfo?.os || 'windows',
        environment,
        status: 'pending',
        boundUid: null,
        createdAt: now.toISOString(),
        createdByUid: signedInUid,
      });

      await setDoc(doc(db, 'organizations', selectedOrgId, 'enrollments', enrollmentId), {
        enrollmentId,
        orgId: selectedOrgId,
        agentId,
        tokenHash,
        status: 'pending',
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
        createdByUid: signedInUid,
      });

      const claimRes = await invokeHostIpc('claim_enrollment', {
        token: rawToken,
        orgId: selectedOrgId,
        enrollmentId,
        projectId: firebaseClientConfig.projectId,
        apiKey: firebaseClientConfig.apiKey,
        profile: environment,
      });

      const claimData = (claimRes.data || {}) as { claimed?: boolean; agentId?: string };
      if (!claimRes.ok || claimData.claimed !== true) {
        try {
          await updateDoc(doc(db, 'organizations', selectedOrgId, 'enrollments', enrollmentId), {
            status: 'failed',
          });
        } catch {
          // Best-effort rollback of unclaimed enrollment
        }
        throw new Error(
          claimRes.error || 'Local Host Agent failed to claim enrollment credentials.'
        );
      }

      const verifyRes = await invokeHostIpc('get_registration_status', {
        orgId: selectedOrgId,
        agentId,
        environment,
      });
      const verifyData = (verifyRes.data || {}) as { registered?: boolean; agentId?: string };
      if (!verifyRes.ok || !verifyData.registered) {
        throw new Error(
          verifyRes.error || 'Host Agent claimed token but did not report registered state.'
        );
      }

      await setDoc(doc(collection(db, 'organizations', selectedOrgId, 'audit_logs')), {
        orgId: selectedOrgId,
        actorUid: signedInUid,
        actorRole: orgs.find((o) => o.id === selectedOrgId)?.role || 'owner',
        action: 'machine.registered_via_connection_center',
        targetType: 'agent',
        targetId: agentId,
        details: { machineName: machineName.trim(), environment },
        createdAt: now.toISOString(),
      });

      const info: RegisteredMachineInfo = {
        orgId: selectedOrgId,
        orgName: orgs.find((o) => o.id === selectedOrgId)?.name || selectedOrgId,
        agentId,
        machineName: machineName.trim(),
        environment,
      };
      setDoneInfo(info);
      onRegistered(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Machine registration failed');
    } finally {
      setBusy(false);
    }
  };

  if (doneInfo) {
    return (
      <div className="max-w-2xl rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-2">
        <div className="flex items-center gap-2 text-emerald-300">
          <CheckCircle2 className="h-6 w-6" />
          <h2 className="text-xl font-bold">Machine Registered & Synchronized</h2>
        </div>
        <p className="text-sm text-slate-200">
          <strong>{doneInfo.machineName}</strong> ({doneInfo.environment}) is enrolled in{' '}
          <strong>{doneInfo.orgName}</strong>.
        </p>
        <p className="text-xs text-slate-400">Agent ID: {doneInfo.agentId}</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      {!isFirebaseConfigured && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
          Firebase environment variables are not configured in Connection Center.
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {!signedInUid ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-cyan-400" />
            <h2 className="text-xl font-bold">Sign In to Argus Sentinel</h2>
          </div>
          <form onSubmit={handleEmailSignIn} className="space-y-3">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@company.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-cyan-500 py-2 text-sm font-semibold text-slate-950"
            >
              Sign In with Email
            </button>
          </form>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={busy}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 text-sm font-medium hover:bg-slate-800"
          >
            Continue with Google
          </button>
        </div>
      ) : (
        <form
          onSubmit={handleRegisterMachine}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-cyan-400" />
            <h2 className="text-xl font-bold">Organization & Machine Registration</h2>
          </div>

          <div>
            <label className="block text-xs text-slate-400">Target Organization</label>
            <select
              required
              value={selectedOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400">Friendly Machine Name</label>
            <input
              required
              value={machineName}
              onChange={(e) => setMachineName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400">Environment</label>
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as MachineEnvironment)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="Development">Development</option>
              <option value="Testing">Testing</option>
              <option value="Staging">Staging</option>
              <option value="Production">Production</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={busy || !selectedOrgId}
            className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
          >
            Enroll & Register Machine
          </button>
        </form>
      )}
    </div>
  );
}
