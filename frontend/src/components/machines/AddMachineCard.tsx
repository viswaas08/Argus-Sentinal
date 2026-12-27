import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { CheckCircle2, Clock, Copy, Plus, Server } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import { createMachineEnrollment } from '../../services/backendApi';

export function AddMachineCard() {
  const { user } = useAuth();
  const { activeWorkspace, permissions } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState('Production');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{
    agentId: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [claimStatus, setClaimStatus] = useState<string>('pending');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!issued) return;
    const updateTimer = () => {
      const rem = Math.max(0, Math.floor((Date.parse(issued.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    updateTimer();
    const id = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(id);
  }, [issued]);

  useEffect(() => {
    if (!issued || !orgId || !db) return;
    return onSnapshot(doc(db, 'organizations', orgId, 'agents', issued.agentId), (snap) => {
      if (snap.exists()) {
        setClaimStatus(String(snap.data()?.status || 'pending'));
      }
    });
  }, [issued, orgId]);

  if (!permissions.canManageMachines) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !orgId || !name.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await createMachineEnrollment(user, orgId, {
        name: name.trim(),
        environment,
      });
      setIssued({ agentId: res.agentId, code: res.code, expiresAt: res.expiresAt });
      setClaimStatus('pending');
      setCopied(false);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create machine enrollment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!issued) return;
    await navigator.clipboard.writeText(issued.code);
    setCopied(true);
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <section className="rounded-lg border border-[#E8ECEF] bg-white p-6 shadow-sm space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-tl-lg rounded-br-lg bg-[#E8F5E9] text-[#4CAF4F]">
          <Server className="h-4 w-4" />
        </span>
        <div>
          <h2 className="font-display text-base font-semibold text-[#4D4D4D]">
            Add Windows Machine
          </h2>
          <p className="text-xs text-[#717171]">
            Generate a single-use enrollment code (valid 10 minutes) for Argus Connection Center.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-3 py-2 text-xs text-[#C44747]">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-3">
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Machine name (e.g. WIN-PROD-01)"
          className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#4D4D4D]"
        />
        <select
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          aria-label="Machine environment"
          className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#4D4D4D]"
        >
          <option value="Production">Production</option>
          <option value="Staging">Staging</option>
          <option value="Testing">Testing</option>
          <option value="Development">Development</option>
        </select>
        <button
          type="submit"
          disabled={submitting || !name.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#4CAF4F] px-4 py-2 text-sm font-medium text-white hover:bg-[#43A047] disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {submitting ? 'Generating...' : 'Add machine'}
        </button>
      </form>

      {issued && (
        <div className="rounded-md border border-[#4CAF4F]/30 bg-[#E8F5E9]/40 p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#4D4D4D]">
              One-Time Enrollment Code (shown once)
            </span>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1 font-mono text-[#717171]">
                <Clock className="h-3.5 w-3.5" />
                {secondsLeft > 0 ? `Expires in ${mm}:${ss}` : 'Expired'}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono font-semibold ${
                  claimStatus === 'ready'
                    ? 'bg-[#4CAF4F] text-white'
                    : 'bg-white text-[#4D4D4D] border border-[#E4E7EC]'
                }`}
              >
                {claimStatus === 'ready' && <CheckCircle2 className="h-3 w-3" />}
                Status: {claimStatus}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 break-all rounded border border-[#E4E7EC] bg-white px-3 py-2 font-mono text-[11px] text-[#263238]">
              {issued.code}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md border border-[#4CAF4F] bg-white px-3 py-2 font-medium text-[#4CAF4F] hover:bg-[#4CAF4F] hover:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? 'Copied' : 'Copy code'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
