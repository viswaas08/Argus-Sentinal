import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  KeyRound,
  LogOut,
  Mail,
  RotateCcw,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { clearAllWorkspaceLogsAndReset } from '../services/intelligence/incidentRecorder';
import {
  checkAiWorkerHealth,
  clearAiUsageLogs,
  getAiUsageLogs,
  getAiUsageSummary,
  getAiWorkerUrl,
  setAiWorkerUrl,
  type WorkerAiUsageEntry,
} from '../services/ai/workerAiClient';
import { PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

const SIMULATOR_CONSOLES = [
  {
    name: 'KernelWatch (Linux)',
    category: 'Linux Simulator',
    description: 'Virtual Linux host metrics, systemd services, and PostgreSQL pool simulation.',
    to: '/sim/kernelwatch',
    hostLabel: '/sim/kernelwatch',
  },
  {
    name: 'Windows Health',
    category: 'Windows Simulator',
    description: 'Windows service health, memory pressure, and dependency fault injection.',
    to: '/sim/windows-health',
    hostLabel: '/sim/windows-health',
  },
  {
    name: 'InfraPulse Fleet',
    category: 'Fleet Simulator',
    description: 'Multi-node fleet telemetry, latency spikes, and regional health simulation.',
    to: '/sim/infrapulse',
    hostLabel: '/sim/infrapulse',
  },
  {
    name: 'Agent Service',
    category: 'Device Service',
    description: 'Edge telemetry agent simulation and 1-code-per-device registration console.',
    to: '/sim/agent',
    hostLabel: '/sim/agent',
  },
];

function logStatusBadge(status: WorkerAiUsageEntry['status']) {
  switch (status) {
    case 'success':
      return 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]';
    case 'suppressed':
      return 'border-[#54799F]/30 bg-[#54799F]/10 text-[#344B67]';
    case 'error':
      return 'border-[#C44747]/30 bg-[#C44747]/10 text-[#C44747]';
    default:
      return 'border-[#B7791F]/30 bg-[#B7791F]/10 text-[#B7791F]';
  }
}

export function ProfilePage() {
  const { user, profile, updateUserProfile, bindAiWorkerUrl, linkEmailPassword, signOut } = useAuth();
  const { activeWorkspace, workspaces, pendingInvitations, acceptInvitation, declineInvitation, switchWorkspace } =
    useTenant();

  const initialName = profile?.displayName || user?.displayName || '';
  const [displayName, setDisplayName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [linkingPassword, setLinkingPassword] = useState(false);
  const [workerUrl, setWorkerUrlInput] = useState(() => profile?.aiWorkerUrl || getAiWorkerUrl());
  const [testingWorker, setTestingWorker] = useState(false);
  const [aiLogs, setAiLogs] = useState<WorkerAiUsageEntry[]>(() => getAiUsageLogs());
  const [visibleLogsCount, setVisibleLogsCount] = useState(8);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | WorkerAiUsageEntry['status']>('all');

  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resettingWorkspace, setResettingWorkspace] = useState(false);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const canResetWorkspace = Boolean(
    activeWorkspace &&
      ((activeWorkspace.org.type === 'individual' && activeWorkspace.role === 'owner') ||
        (activeWorkspace.org.type === 'organization' &&
          (activeWorkspace.role === 'admin' || activeWorkspace.role === 'owner')))
  );

  const boundWorkerUrl = profile?.aiWorkerUrl || getAiWorkerUrl();
  const hasPasswordProvider = Boolean(user?.providerData?.some((p) => p.providerId === 'password'));
  const nameChanged = displayName.trim().length > 0 && displayName.trim() !== initialName.trim();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameChanged) return;
    setMsg(null);
    setErr(null);
    setSaving(true);
    try {
      await updateUserProfile(displayName.trim());
      setMsg('Profile updated. Your Firebase UID and workspace ownership remain preserved.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWorkerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    setTestingWorker(true);
    try {
      const saved = setAiWorkerUrl(workerUrl);
      if (!saved) {
        await bindAiWorkerUrl(null);
        setMsg('Unbound Cloudflare AI Worker URL from your profile.');
        return;
      }
      const health = await checkAiWorkerHealth(saved);
      await bindAiWorkerUrl(saved);
      setMsg(
        health.available
          ? `Permanently bound AdaptationLabs Worker (${health.model}) to your profile until you manually unbind.`
          : 'Worker bound to your profile, but the AdaptationLabs secret is not set in the Worker yet.'
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to connect to Cloudflare AI Worker.');
    } finally {
      setTestingWorker(false);
    }
  };

  const handleUnbindWorker = async () => {
    setMsg(null);
    setErr(null);
    setTestingWorker(true);
    try {
      await bindAiWorkerUrl(null);
      setWorkerUrlInput('');
      setMsg('AdaptationLabs AI Worker unbound from your profile.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to unbind Worker.');
    } finally {
      setTestingWorker(false);
    }
  };

  const handleLinkPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    if (newPassword !== confirmPassword) {
      setErr('Passwords do not match.');
      return;
    }
    setLinkingPassword(true);
    try {
      await linkEmailPassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setMsg(
        'Email & Password sign-in is now linked to your Google OAuth account. You can sign in on any other system with your email and this password to access the exact same workspace.'
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to link password.');
    } finally {
      setLinkingPassword(false);
    }
  };

  const workspaceNameNormalized = (activeWorkspace?.org.name || '').trim().toLowerCase();
  const resetConfirmMatches =
    Boolean(workspaceNameNormalized) &&
    resetConfirmText.trim().toLowerCase() === workspaceNameNormalized;

  const handleConfirmResetWorkspace = async () => {
    if (!activeWorkspace || !user || !canResetWorkspace || !resetConfirmMatches) return;

    setResettingWorkspace(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await clearAllWorkspaceLogsAndReset({
        orgId: activeWorkspace.org.id,
        actorUid: user.uid,
        actorRole: activeWorkspace.role,
      });
      setAiLogs(getAiUsageLogs());
      setShowResetModal(false);
      setResetConfirmText('');
      setMsg(
        res.failedCollections.length > 0
          ? `Cleared ${res.deletedCount} record(s). Skipped: ${res.failedCollections.join(', ')}. Simulator states were preserved.`
          : `Cleared ${res.deletedCount} central workspace record(s) and reset local caches. Simulator states were preserved.`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to clear logs and reset central app.');
    } finally {
      setResettingWorkspace(false);
    }
  };

  const aiSummary = getAiUsageSummary();
  const filteredAiLogs =
    logStatusFilter === 'all' ? aiLogs : aiLogs.filter((l) => l.status === logStatusFilter);
  const visibleAiLogs = filteredAiLogs.slice(0, visibleLogsCount);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        eyebrow="ADMINISTRATION / SETTINGS"
        title="Settings"
        description="Account identity, simulator consoles, AdaptationLabs AI proxy, workspace memberships, and maintenance."
        actions={
          <button
            type="button"
            onClick={() => signOut()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#182230] hover:bg-[#F5F7FA]"
          >
            <LogOut className="h-3.5 w-3.5 text-[#667085]" />
            Sign Out
          </button>
        }
      />

      {msg && (
        <div className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 px-4 py-2.5 text-xs font-medium text-[#27845A]">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-4 py-2.5 text-xs font-medium text-[#C44747]">
          {err}
        </div>
      )}

      {/* ACCOUNT: User Identity + Sign-In Credentials */}
      <div className="grid gap-5 lg:grid-cols-12">
        <form
          onSubmit={handleSave}
          className="lg:col-span-6 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4"
        >
          <div className="flex items-center gap-2.5 border-b border-[#E4E7EC] pb-3">
            <User className="h-4 w-4 text-[#344B67]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[#182230]">User Identity</h2>
              <p className="text-xs text-[#667085]">Profile display name and Firebase authentication ID</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-display-name" className="block text-xs font-medium text-[#182230]">
                Display Name
              </label>
              <input
                id="profile-display-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1.5 w-full min-h-[40px] rounded-md border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#182230] focus:border-[#54799F] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="profile-email" className="block text-xs font-medium text-[#182230]">
                Email (Firebase Auth)
              </label>
              <input
                id="profile-email"
                disabled
                value={user?.email || ''}
                className="mt-1.5 w-full min-h-[40px] rounded-md border border-[#E4E7EC] bg-[#F2F4F7] px-3 py-2 text-sm text-[#667085] cursor-not-allowed"
              />
            </div>
          </div>

          <p className="font-mono text-[11px] text-[#667085]">Firebase UID: {user?.uid}</p>

          <div className="flex items-center justify-end pt-1">
            <button
              type="submit"
              disabled={saving || !nameChanged}
              className="rounded-md bg-[#344B67] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleLinkPassword}
          className="lg:col-span-6 rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#E4E7EC] pb-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4 w-4 text-[#344B67]" />
              <div>
                <h2 className="font-display text-sm font-semibold text-[#182230]">
                  {hasPasswordProvider ? 'Update Email/Password Sign-In' : 'Link Password to OAuth Account'}
                </h2>
                <p className="text-xs text-[#667085]">
                  Password sign-in for <span className="font-medium text-[#182230]">{user?.email}</span>
                </p>
              </div>
            </div>
            <span className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-[10px] text-[#344B67]">
              {hasPasswordProvider ? 'Password Linked' : 'Google OAuth Only'}
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#182230]">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1.5 w-full min-h-[40px] rounded-md border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#182230] focus:border-[#54799F] focus:outline-none"
                placeholder="••••••••"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#182230]">Confirm Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 w-full min-h-[40px] rounded-md border border-[#D0D5DD] bg-white px-3 py-2 text-sm text-[#182230] focus:border-[#54799F] focus:outline-none"
                placeholder="••••••••"
              />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={linkingPassword}
              className="rounded-md bg-[#344B67] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
            >
              {linkingPassword
                ? 'Linking...'
                : hasPasswordProvider
                ? 'Update Password'
                : 'Link Email & Password'}
            </button>
          </div>
        </form>
      </div>

      {/* SIMULATOR CONSOLES */}
      <SectionCard
        title="Simulated Application Consoles"
        subtitle="Launch any simulated console in a new tab to inject failure scenarios or inspect device keys"
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 text-xs">
          {SIMULATOR_CONSOLES.map((sim) => (
            <div
              key={sim.to}
              className="flex flex-col justify-between rounded-md border border-[#E4E7EC] bg-[#F9FAFB] p-4 space-y-3"
            >
              <div className="space-y-1">
                <span className="inline-block rounded border border-[#E4E7EC] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#54799F]">
                  {sim.category}
                </span>
                <h3 className="font-display text-sm font-semibold text-[#182230]">{sim.name}</h3>
                <p className="text-[#667085] leading-relaxed">{sim.description}</p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E4E7EC]">
                <span className="font-mono text-[11px] text-[#667085]">{sim.hostLabel}</span>
                <a
                  href={sim.to}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#344B67] hover:underline"
                >
                  Open console
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* AI INTEGRATION: AdaptationLabs AI Proxy & Usage Diagnostics */}
      <form
        onSubmit={handleSaveWorkerUrl}
        className="rounded-lg border border-[#E4E7EC] bg-white p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] pb-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#344B67]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                AdaptationLabs AI Proxy
              </h2>
              <p className="text-xs text-[#667085]">
                Bound to your user profile ({user?.email || user?.uid}) across sessions until unbound. Secrets remain server-side in the proxy worker.
              </p>
            </div>
          </div>
          <StatusIndicator
            tone={boundWorkerUrl ? 'healthy' : 'neutral'}
            label={boundWorkerUrl ? 'Permanently Bound' : 'Not Bound'}
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            value={workerUrl}
            onChange={(e) => setWorkerUrlInput(e.target.value)}
            placeholder="https://argus-adaption-ai-worker.<your-subdomain>.workers.dev"
            className="flex-1 min-h-[40px] rounded-md border border-[#D0D5DD] bg-white px-3 py-2 font-mono text-xs text-[#182230] focus:border-[#54799F] focus:outline-none"
          />
          <button
            type="submit"
            disabled={testingWorker}
            className="rounded-md bg-[#344B67] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
          >
            {testingWorker ? 'Testing...' : 'Save & Bind Worker'}
          </button>
          {boundWorkerUrl && (
            <button
              type="button"
              disabled={testingWorker}
              onClick={handleUnbindWorker}
              className="rounded-md border border-[#C44747]/40 bg-white px-4 py-2 text-xs font-semibold text-[#C44747] hover:bg-[#C44747]/10 disabled:opacity-50"
            >
              Unbind
            </button>
          )}
        </div>

        {/* AI Usage Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div
            title="Completed, schema-validated AdaptationLabs responses"
            className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5"
          >
            <p className="text-[11px] font-medium text-[#667085]">Successful AI</p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#27845A]">
              {aiSummary.successful}
            </p>
          </div>
          <div
            title="Requests skipped by in-flight deduplication or cooldown cache"
            className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5"
          >
            <p className="text-[11px] font-medium text-[#667085]">Suppressed (Dedup)</p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#344B67]">
              {aiSummary.suppressed}
            </p>
          </div>
          <div
            title="Failed or timed-out AI proxy requests"
            className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5"
          >
            <p className="text-[11px] font-medium text-[#667085]">Failed / Error</p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#C44747]">
              {aiSummary.failed}
            </p>
          </div>
          <div
            title="Mean measured latency across successful AI requests"
            className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5"
          >
            <p className="text-[11px] font-medium text-[#667085]">Avg Latency</p>
            <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[#182230]">
              {aiSummary.successful > 0 ? `${aiSummary.avgLatencyMs} ms` : '—'}
            </p>
          </div>
          <div
            title="Timestamp of most recent successful AI response"
            className="rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5"
          >
            <p className="text-[11px] font-medium text-[#667085]">Last Success</p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#182230]">
              {aiSummary.lastSuccessAt
                ? new Date(aiSummary.lastSuccessAt).toLocaleTimeString()
                : 'No activity yet'}
            </p>
          </div>
        </div>

        {/* Light Structured AI Usage Log */}
        <div className="space-y-3 border-t border-[#E4E7EC] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#182230]">
              AI Usage Log ({filteredAiLogs.length} entries)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={logStatusFilter}
                onChange={(e) =>
                  setLogStatusFilter(e.target.value as 'all' | WorkerAiUsageEntry['status'])
                }
                aria-label="Filter AI usage log by status"
                className="rounded border border-[#E4E7EC] bg-white px-2 py-1 text-xs text-[#182230]"
              >
                <option value="all">All Results</option>
                <option value="success">Success</option>
                <option value="suppressed">Suppressed</option>
                <option value="error">Failed</option>
                <option value="fallback">Fallback</option>
              </select>
              <button
                type="button"
                onClick={() => setAiLogs(getAiUsageLogs())}
                className="rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#344B67] hover:bg-[#F5F7FA]"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAiUsageLogs();
                  setAiLogs([]);
                }}
                className="rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[#667085] hover:text-[#C44747]"
              >
                Clear AI usage log
              </button>
            </div>
          </div>

          {visibleAiLogs.length === 0 ? (
            <p className="text-xs text-[#667085]">
              No AdaptationLabs AI calls recorded for this filter.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7EC] rounded-md border border-[#E4E7EC] bg-white">
              {visibleAiLogs.map((log) => {
                const isExpanded = expandedLogId === log.id;
                return (
                  <div key={log.id} className="px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            title={log.timestamp}
                            className="font-mono text-[11px] text-[#667085] tabular-nums"
                          >
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </span>
                          <span className="font-semibold text-[#182230]">{log.action}</span>
                          <span className="font-mono text-[11px] text-[#54799F]">
                            {log.applicationId}
                          </span>
                        </div>
                        <p className="text-[#667085] truncate">{log.summary}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${logStatusBadge(
                            log.status
                          )}`}
                        >
                          {log.status}
                        </span>
                        <span className="font-mono text-[11px] text-[#667085]">
                          {log.model} · {log.latencyMs} ms
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                          className="inline-flex items-center gap-0.5 font-medium text-[#344B67] hover:underline"
                        >
                          Details
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                    {isExpanded && (
                      <div className="mt-2 rounded border border-[#E4E7EC] bg-[#F9FAFB] p-2.5 font-mono text-[11px] text-[#667085] grid gap-1 sm:grid-cols-2">
                        <span>Request ID: {log.id}</span>
                        <span>Timestamp: {log.timestamp}</span>
                        <span>Fingerprint: {log.evidenceFingerprint || '—'}</span>
                        <span>
                          Tokens:{' '}
                          {log.tokens?.total !== null && log.tokens?.total !== undefined
                            ? `${log.tokens.total} total`
                            : 'Not reported by provider'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {filteredAiLogs.length > visibleLogsCount && (
            <button
              type="button"
              onClick={() => setVisibleLogsCount((c) => c + 8)}
              className="rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#344B67] hover:bg-[#F5F7FA]"
            >
              Load more ({filteredAiLogs.length - visibleLogsCount} remaining)
            </button>
          )}
        </div>
      </form>

      {/* Pending Team Invitations */}
      {pendingInvitations.length > 0 && (
        <SectionCard
          title="Pending Team Invitations"
          subtitle="Accept or decline organization workspace invitations"
        >
          <div className="space-y-2.5">
            {pendingInvitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#B7791F]/30 bg-[#B7791F]/5 p-3.5 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <Mail className="h-4 w-4 text-[#B7791F]" />
                  <div>
                    <p className="font-semibold text-[#182230]">
                      {inv.orgName || inv.orgId} — Role:{' '}
                      <span className="uppercase">{inv.role}</span>
                    </p>
                    <p className="text-[#667085]">
                      Invited as {inv.fullName} ({inv.email})
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => acceptInvitation(inv)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#27845A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#216f4c]"
                  >
                    <Check className="h-3.5 w-3.5" /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => declineInvitation(inv)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#C44747]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#C44747] hover:bg-[#C44747]/10"
                  >
                    <X className="h-3.5 w-3.5" /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* WORKSPACE MEMBERSHIPS */}
      <SectionCard
        title="Workspace Memberships"
        subtitle="Switch between your active Individual and Organization workspaces"
        action={
          <Link
            to="/app/team"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#344B67] hover:underline"
          >
            <Users className="h-3.5 w-3.5" />
            Manage Members &amp; Access
          </Link>
        }
      >
        <div className="divide-y divide-[#E4E7EC]">
          {workspaces.map((w) => {
            const isCurrent = activeWorkspace?.org.id === w.org.id;
            return (
              <div
                key={w.org.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-[#182230]">{w.org.name}</p>
                    <span className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-[10px] uppercase text-[#344B67]">
                      {w.role}
                    </span>
                    {isCurrent && <StatusIndicator tone="healthy" label="Current workspace" />}
                  </div>
                  <p className="text-[#667085]">
                    {w.org.type === 'individual' ? 'Individual Workspace' : 'Team Organization'} · ID:{' '}
                    <code className="font-mono text-[#182230]">{w.org.id}</code>
                  </p>
                </div>
                {!isCurrent && (
                  <button
                    type="button"
                    onClick={() => switchWorkspace(w.org.id)}
                    className="rounded-md border border-[#344B67] bg-white px-3 py-1.5 text-xs font-semibold text-[#344B67] hover:bg-[#344B67] hover:text-white"
                  >
                    Switch workspace
                  </button>
                )}
              </div>
            );
          })}
          {workspaces.length === 0 && (
            <p className="py-3 text-xs text-[#667085]">No active workspace memberships yet.</p>
          )}
        </div>
      </SectionCard>

      {/* DANGER ZONE */}
      {canResetWorkspace && activeWorkspace && (
        <div className="rounded-lg border border-[#C44747]/40 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#C44747]" />
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#C44747]">
                  Danger Zone
                </span>
              </div>
              <h2 className="font-display text-sm font-semibold text-[#182230]">
                Clear All Logs &amp; Reset Central App
              </h2>
              <p className="text-xs text-[#667085] max-w-3xl">
                Authorised for Individual <strong className="text-[#182230]">owner</strong> and Organization{' '}
                <strong className="text-[#182230]">admin</strong>/<strong className="text-[#182230]">owner</strong>{' '}
                roles. Deletes central telemetry, incidents, recovery executions, simulator commands, verification results, AI analysis records, and local browser AI usage logs for{' '}
                <strong className="text-[#182230]">{activeWorkspace.org.name}</strong>. Connected simulators, registered applications, team members, and immutable audit logs are preserved.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setResetConfirmText('');
                setShowResetModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#C44747] bg-white px-3.5 py-2 text-xs font-semibold text-[#C44747] hover:bg-[#C44747] hover:text-white transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Review reset
            </button>
          </div>

          {showResetModal && (
            <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/5 p-4 space-y-3 text-xs">
              <p className="font-semibold text-[#182230]">
                Confirm Central App Reset for "{activeWorkspace.org.name}"
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded border border-[#E4E7EC] bg-white p-2.5">
                  <p className="font-semibold text-[#C44747]">Will be permanently deleted</p>
                  <p className="mt-1 text-[#667085]">
                    telemetry, incidents, recoveryExecutions, simulatorCommands, verificationResults, ai_analyses, and local AI usage logs.
                  </p>
                </div>
                <div className="rounded border border-[#E4E7EC] bg-white p-2.5">
                  <p className="font-semibold text-[#27845A]">Will be retained</p>
                  <p className="mt-1 text-[#667085]">
                    audit_logs (logs reset event), registered applications, team memberships, and current simulator states.
                  </p>
                </div>
              </div>
              <label className="block font-medium text-[#182230]">
                Type <code className="font-mono text-[#C44747]">{activeWorkspace.org.name}</code> to confirm:
                <input
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder={activeWorkspace.org.name}
                  className="mt-1.5 w-full min-h-[38px] rounded-md border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs text-[#182230]"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={resettingWorkspace || !resetConfirmMatches}
                  onClick={handleConfirmResetWorkspace}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#C44747] px-3.5 py-2 font-semibold text-white hover:bg-[#A63838] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {resettingWorkspace ? 'Clearing & Resetting...' : 'Confirm & Reset Central App'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowResetModal(false)}
                  className="rounded-md border border-[#E4E7EC] bg-white px-3 py-2 font-medium text-[#667085] hover:bg-[#F5F7FA]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
