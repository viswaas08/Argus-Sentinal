import React, { useState } from 'react';
import { Check, Copy, KeyRound, Send, Sliders, Sparkles } from 'lucide-react';
import {
  defaultDesignatedApiKey,
  type SimulatorTelemetryDoc,
} from '../services/simulators/firestoreBridge';
import { generateRandomAiErrorTemplate } from '../services/ai/workerAiClient';

interface SimulatorTopBarProps {
  apiEndpoint: string;
  accentClass?: string;
  currentState: SimulatorTelemetryDoc;
  onSendCustomMock: (next: SimulatorTelemetryDoc) => void;
}

export function SimulatorTopBar({
  apiEndpoint,
  accentClass: _accentClass,
  currentState,
  onSendCustomMock,
}: SimulatorTopBarProps) {
  const [copied, setCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const designatedKey = defaultDesignatedApiKey(currentState.applicationId);
  const [cpu, setCpu] = useState(String(currentState.cpuUsagePercent ?? 45));
  const [mem, setMem] = useState(String(currentState.memoryUsagePercent ?? 60));
  const [disk, setDisk] = useState(String(currentState.diskUsagePercent ?? 50));
  const [latency, setLatency] = useState(String(currentState.averageLatencyMs ?? 25));
  const [status, setStatus] = useState<string>(String(currentState.status || 'healthy'));
  const [dbStatus, setDbStatus] = useState<string>(
    String(currentState.dependencies?.database || 'healthy')
  );
  const [generatingAi, setGeneratingAi] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  const handleGenerateRandomError = async () => {
    setGeneratingAi(true);
    try {
      const tpl = await generateRandomAiErrorTemplate(currentState.applicationId);
      setCpu(String(tpl.cpuUsagePercent));
      setMem(String(tpl.memoryUsagePercent));
      setDisk(String(tpl.diskUsagePercent));
      setLatency(String(tpl.averageLatencyMs));
      setStatus(tpl.status);
      setDbStatus(tpl.dbStatus);
      setShowCustom(true);
      setTemplateNotice(`Generated '${tpl.name}' (${tpl.generatedBy})`);
      onSendCustomMock({
        ...currentState,
        status: tpl.status,
        cpuUsagePercent: tpl.cpuUsagePercent,
        memoryUsagePercent: tpl.memoryUsagePercent,
        diskUsagePercent: tpl.diskUsagePercent,
        averageLatencyMs: tpl.averageLatencyMs,
        dependencies: {
          ...(currentState.dependencies || {}),
          database: tpl.dbStatus,
        },
        activeScenario: tpl.activeScenario,
      });
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(apiEndpoint);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleCopyKey = async () => {
    await navigator.clipboard.writeText(designatedKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSendCustomMock({
      ...currentState,
      status,
      cpuUsagePercent: Number(cpu) || 0,
      memoryUsagePercent: Number(mem) || 0,
      diskUsagePercent: Number(disk) || 0,
      averageLatencyMs: Number(latency) || 0,
      dependencies: {
        ...(currentState.dependencies || {}),
        database: dbStatus,
      },
      activeScenario: status === 'healthy' ? 'none' : 'custom-mock-payload',
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E7EC] bg-white px-4 py-2.5 text-xs text-[#182230]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-[11px] text-[#667085]">
            ID: {currentState.applicationId}
          </span>
          <span className="font-semibold uppercase tracking-wider text-[#667085]">API:</span>
          <code className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-1 font-mono text-[#182230]">
            {apiEndpoint}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2 py-1 text-[11px] text-[#182230] hover:bg-[#F5F7FA]"
          >
            {copied ? <Check className="h-3 w-3 text-[#27845A]" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy URL'}
          </button>
          <span className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-1 font-mono text-[11px] text-[#B7791F]">
            <KeyRound className="h-3 w-3" /> {designatedKey}
          </span>
          <button
            type="button"
            onClick={handleCopyKey}
            className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2 py-1 text-[11px] text-[#182230] hover:bg-[#F5F7FA]"
          >
            {copiedKey ? <Check className="h-3 w-3 text-[#27845A]" /> : <Copy className="h-3 w-3" />}
            {copiedKey ? 'Key Copied' : 'Copy Key'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={generatingAi}
            onClick={() => void handleGenerateRandomError()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#B7791F]/40 bg-[#B7791F]/10 px-3 py-1 text-xs font-medium text-[#B7791F] hover:bg-[#B7791F]/20 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {generatingAi ? 'Generating...' : 'Random AI Error Template'}
          </button>
          <button
            type="button"
            onClick={() => setShowCustom((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-1 text-xs font-medium text-[#182230] hover:bg-[#E4E7EC]/60"
          >
            <Sliders className="h-3.5 w-3.5" />
            {showCustom ? 'Hide Custom Mock Sender' : 'Send Custom Mock Data'}
          </button>
        </div>
      </div>

      {templateNotice && (
        <p className="font-mono text-[11px] text-[#B7791F]">{templateNotice}</p>
      )}

      {showCustom && (
        <form
          onSubmit={handleSubmit}
          className="grid gap-3 rounded-lg border border-[#E4E7EC] bg-white p-4 text-xs sm:grid-cols-7"
        >
          <label className="block">
            <span className="text-[#667085]">CPU %</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={cpu}
              onChange={(e) => setCpu(e.target.value)}
              className="mt-1 w-full rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-[#182230]"
            />
          </label>
          <label className="block">
            <span className="text-[#667085]">Memory %</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={mem}
              onChange={(e) => setMem(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Disk %</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={disk}
              onChange={(e) => setDisk(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Latency (ms)</span>
            <input
              type="number"
              min={0}
              value={latency}
              onChange={(e) => setLatency(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">App Status</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="healthy">healthy</option>
              <option value="degraded">degraded</option>
              <option value="unhealthy">unhealthy</option>
            </select>
          </label>
          <label className="block">
            <span className="text-slate-400">DB Status</span>
            <select
              value={dbStatus}
              onChange={(e) => setDbStatus(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="healthy">healthy</option>
              <option value="degraded">degraded</option>
              <option value="unhealthy">unhealthy</option>
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Send className="h-3.5 w-3.5" /> Push Mock
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
