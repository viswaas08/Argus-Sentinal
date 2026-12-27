import React, { useState } from 'react';
import { Bell, LogOut, RotateCcw, Save, Sparkles, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { saveAlertSettingsApi, sendTestAlertApi } from '../services/backendApi';
import { clearAllWorkspaceLogsAndReset } from '../services/intelligence/incidentRecorder';
import { getAiWorkerUrl, setAiWorkerUrl } from '../services/ai/workerAiClient';
import { PageHeader, SectionCard } from '../components/ui/ExecutiveUI';

export function ProfilePage() {
  const { user, profile, signOut } = useAuth();
  const { activeWorkspace, permissions } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const [samplingSecs, setSamplingSecs] = useState(15);
  const [heartbeatSecs, setHeartbeatSecs] = useState(120);
  const [syncSecs, setSyncSecs] = useState(7200);
  const [emailsRaw, setEmailsRaw] = useState('');
  const [telegramRaw, setTelegramRaw] = useState('');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [workerUrl, setWorkerUrlState] = useState(getAiWorkerUrl());
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiWorkerUrl(workerUrl.trim());
    if (!user || !orgId) {
      setStatusMsg('Local AI endpoint URL saved.');
      return;
    }
    try {
      const emails = emailsRaw.split(',').map((s) => s.trim()).filter(Boolean);
      const telegramChatIds = telegramRaw.split(',').map((s) => s.trim()).filter(Boolean);
      await saveAlertSettingsApi(user, orgId, {
        emails,
        telegramChatIds,
        enabled: true,
        aiEnabled,
      });
      setStatusMsg('Workspace notification, sync, and AI settings saved.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save backend settings.');
    }
  };

  const handleTestAlert = async () => {
    if (!user || !orgId) return;
    try {
      await sendTestAlertApi(user, orgId);
      setStatusMsg('Test alert dispatched.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Test alert failed.');
    }
  };

  const handleClearReset = async () => {
    if (!user || !orgId) return;
    setResetting(true);
    try {
      const res = await clearAllWorkspaceLogsAndReset({
        orgId,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      setStatusMsg(`Cleared ${res.deletedCount} workspace operational records.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Workspace & Agent Settings"
        description="Configure hybrid sync intervals, alert recipients, advisory AI endpoint, and account controls."
      />

      {statusMsg && (
        <div className="rounded-lg border border-[#4CAF4F]/40 bg-[#E8F5E9] px-4 py-3 text-xs font-medium text-[#2E7D32]">
          {statusMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Operator Account" subtitle="Authenticated workspace identity">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-500/15 text-[#F97316]">
                <User className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">
                  {profile?.displayName || user?.email || 'Operator'}
                </p>
                <p className="text-xs text-slate-400">
                  Role: {activeWorkspace?.role || 'none'} · Workspace: {activeWorkspace?.org.name || 'None'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#262B36] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E222B]"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </SectionCard>

        <SectionCard title="Monitoring & Hybrid Sync Defaults" subtitle="Configurable intervals for Rust background agents">
          <div className="grid grid-cols-3 gap-3 text-xs">
            <label className="block">
              <span className="text-slate-400">Sample (sec)</span>
              <input
                type="number"
                value={samplingSecs}
                onChange={(e) => setSamplingSecs(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-slate-400">Heartbeat (sec)</span>
              <input
                type="number"
                value={heartbeatSecs}
                onChange={(e) => setHeartbeatSecs(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-slate-400">2h Sync (sec)</span>
              <input
                type="number"
                value={syncSecs}
                onChange={(e) => setSyncSecs(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-2.5 py-1.5 text-slate-100"
              />
            </label>
          </div>
        </SectionCard>
      </div>

      <form onSubmit={handleSaveSettings}>
        <SectionCard title="Notifications & Advisory AI" subtitle="Email, Telegram, and server-side AdaptationLabs AI proxy">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="font-medium text-slate-400">Alert Email Recipients (comma-separated)</span>
              <input
                value={emailsRaw}
                onChange={(e) => setEmailsRaw(e.target.value)}
                placeholder="ops@company.com, oncall@company.com"
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-slate-400">Telegram Chat IDs (comma-separated)</span>
              <input
                value={telegramRaw}
                onChange={(e) => setTelegramRaw(e.target.value)}
                placeholder="123456789"
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label className="block text-xs sm:col-span-2">
              <span className="font-medium text-slate-400">Backend / AI Gateway Base URL</span>
              <input
                value={workerUrl}
                onChange={(e) => setWorkerUrlState(e.target.value)}
                placeholder="https://argus-backend.onrender.com"
                className="mt-1 w-full rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-2 text-sm text-slate-100"
              />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#262B36] pt-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="accent-[#F97316]"
              />
              <Sparkles className="h-3.5 w-3.5 text-[#F97316]" /> Enable Advisory AI Root-Cause Explanations
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleTestAlert}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262B36] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1E222B]"
              >
                <Bell className="h-3.5 w-3.5 text-[#F97316]" /> Send Test Alert
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#EA580C]"
              >
                <Save className="h-3.5 w-3.5" /> Save Settings
              </button>
            </div>
          </div>
        </SectionCard>
      </form>

      {permissions?.canManageOrgSettings && (
        <SectionCard title="Danger Zone" subtitle="Clear workspace operational telemetry and incident history (preserves immutable audit_logs)">
          <button
            type="button"
            disabled={resetting}
            onClick={handleClearReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {resetting ? 'Clearing...' : 'Clear Workspace Logs & Reset'}
          </button>
        </SectionCard>
      )}
    </div>
  );
}
