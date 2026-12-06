import { useEffect, useState } from 'react';
import { Bot, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import {
  fetchAISettings,
  testAIConnectivity,
  updateAISettings,
  type AISettingsPayload,
  type AIStatusResponse,
} from '../services/aiClient';

export function AiSettingsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions } = useTenant();
  const [status, setStatus] = useState<AIStatusResponse | null>(null);
  const [form, setForm] = useState<AISettingsPayload>({
    enabled: true,
    assistant_enabled: true,
    incident_analysis_enabled: true,
    diagnostics_enabled: true,
    max_requests_per_minute: 30,
    configured_model: '',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setErr(null);
    try {
      const data = await fetchAISettings();
      setStatus(data);
      setForm(data.settings);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'AI runtime is unreachable');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleTest = async () => {
    if (!user || !activeWorkspace) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const avail = await testAIConnectivity(user, activeWorkspace.org.id);
      if (avail.available) {
        setMsg(`Adaption API connected. Active model: ${avail.model}`);
      } else {
        setErr(avail.error || 'Adaption API unavailable');
      }
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Connectivity test failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!user || !activeWorkspace || !permissions.canManageOrgSettings) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await updateAISettings(user, activeWorkspace.org.id, activeWorkspace.role, form);
      setMsg('AI settings updated.');
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save AI settings');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">AI Settings & Observability</h1>
          <p className="text-sm text-slate-400">
            Configure Adaption Labs AI provider, feature toggles, rate limits, and usage metrics.
            API keys are stored server-side only and never displayed here.
          </p>
        </div>
        <button
          type="button"
          onClick={handleTest}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Test Adaption Connectivity
        </button>
      </div>

      {msg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-300">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300">
          {err}
        </div>
      )}

      {/* Provider & Usage Summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <span className="text-xs text-slate-400">Provider Status</span>
          <div className="mt-1 flex items-center gap-1.5 font-semibold">
            {status?.availability.available ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertCircle className="h-4 w-4 text-amber-400" />
            )}
            <span>{status?.availability.available ? 'Connected' : 'Unavailable'}</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <span className="text-xs text-slate-400">Active Model</span>
          <p className="mt-1 truncate text-sm font-semibold">
            {status?.availability.model || form.configured_model || 'Auto-discover'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <span className="text-xs text-slate-400">Requests / Tokens</span>
          <p className="mt-1 text-sm font-semibold">
            {status?.observability.request_count ?? 0} / {status?.observability.total_tokens ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <span className="text-xs text-slate-400">Last Success</span>
          <p className="mt-1 truncate text-xs text-slate-300">
            {status?.observability.last_success_at || 'Never'}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-cyan-400" />
          <h2 className="font-semibold">Feature Toggles & Limits</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            Enable Adaption Labs AI
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.assistant_enabled}
              onChange={(e) => setForm({ ...form, assistant_enabled: e.target.checked })}
            />
            Enable Argus AI Assistant
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.incident_analysis_enabled}
              onChange={(e) => setForm({ ...form, incident_analysis_enabled: e.target.checked })}
            />
            Enable AI Incident Intelligence
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.diagnostics_enabled}
              onChange={(e) => setForm({ ...form, diagnostics_enabled: e.target.checked })}
            />
            Enable AI Diagnostics
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-slate-400">Configured Model ID</label>
            <input
              value={form.configured_model}
              onChange={(e) => setForm({ ...form, configured_model: e.target.value })}
              placeholder="Leave blank to use Adaption /models discovery"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400">Rate Limit (requests/min)</label>
            <input
              type="number"
              min={1}
              max={300}
              value={form.max_requests_per_minute}
              onChange={(e) =>
                setForm({ ...form, max_requests_per_minute: Number(e.target.value) })
              }
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {permissions.canManageOrgSettings && (
          <button
            type="button"
            disabled={busy}
            onClick={handleSave}
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950"
          >
            Save AI Settings
          </button>
        )}
      </div>
    </div>
  );
}
