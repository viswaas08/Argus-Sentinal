import React, { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Bot, Send, Trash2, Copy, Check, RefreshCw, AlertCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { deriveAgentStatus } from '../lib/agentStatus';
import { sendAIChat } from '../services/aiClient';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  references?: string[];
}

const SUGGESTED_QUESTIONS = [
  'Summarize current system health and host connectivity.',
  'Why is an enrolled host showing offline or degraded?',
  'Summarize open incidents and recommended investigation steps.',
  'Explain ArgusHostAgent Windows service or named pipe connection failures.',
];

export function AiAssistantPage() {
  const { user } = useAuth();
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(query(collection(db, 'organizations', orgId, 'agents'), limit(25)), (s) =>
      setAgents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), limit(20)),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'audit_logs'),
        orderBy('createdAt', 'desc'),
        limit(15)
      ),
      (s) => setEvents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    [u1, u2, u3].forEach(registerListener);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [activeWorkspace, registerListener]);

  const ask = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || !user || !activeWorkspace) return;
    setError(null);
    setLastPrompt(trimmed);
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');
    setLoading(true);

    try {
      const context = {
        workspace: { id: activeWorkspace.org.id, name: activeWorkspace.org.name },
        hosts: agents.map((a) => ({
          id: a.id,
          hostname: a.hostname || a.name,
          os: a.os,
          version: a.agentVersion,
          derivedStatus: deriveAgentStatus(
            a.status as string | undefined,
            a.lastHeartbeat as string | undefined
          ),
          lastHeartbeat: a.lastHeartbeat,
        })),
        openIncidents: incidents.filter((i) => i.status !== 'resolved').slice(0, 10),
        recentAuditEvents: events.slice(0, 10),
      };

      const res = await sendAIChat(
        user,
        activeWorkspace.org.id,
        trimmed,
        context,
        messages.map((m) => ({ role: m.role, content: m.content }))
      );

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.content,
          model: `${res.provider} / ${res.model}`,
          references: res.references,
        },
      ]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Adaption AI runtime is unavailable. Core Argus monitoring remains active.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    ask(input);
  };

  const copyMessage = (idx: number, content: string) => {
    navigator.clipboard?.writeText(content);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Argus AI Assistant</h1>
          <p className="text-sm text-slate-400">
            Powered by Adaption Labs AI using real workspace telemetry. Advisory only — never
            executes unapproved commands.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setMessages([]);
            setError(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
        >
          <Trash2 className="h-3.5 w-3.5" /> Clear Conversation
        </button>
      </div>

      {/* Suggested Diagnostic Questions */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => ask(q)}
            className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat History */}
      <div className="flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-4">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-400">
            <Bot className="h-8 w-8 text-cyan-400" />
            <p className="mt-2 font-medium text-slate-200">Ask about your infrastructure</p>
            <p className="mt-1 max-w-md text-xs text-slate-400">
              Grounded in {agents.length} registered host(s), {incidents.length} incident(s), and{' '}
              {events.length} recent audit event(s).
            </p>
          </div>
        )}

        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`rounded-xl p-4 text-sm ${
              m.role === 'user'
                ? 'ml-auto max-w-2xl bg-cyan-500/15 text-slate-100'
                : 'mr-auto max-w-3xl border border-slate-800 bg-slate-950 text-slate-200'
            }`}
          >
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-semibold uppercase">
                {m.role === 'user' ? 'Operator' : `Argus AI (${m.model || 'Adaption'})`}
              </span>
              {m.role === 'assistant' && (
                <button
                  type="button"
                  onClick={() => copyMessage(idx, m.content)}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  {copiedIdx === idx ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  Copy
                </button>
              )}
            </div>
            <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
            {m.references && m.references.length > 0 && (
              <p className="mt-2 text-[11px] text-cyan-300">
                References: {m.references.join(', ')}
              </p>
            )}
          </div>
        ))}

        {loading && (
          <div className="mr-auto max-w-md rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-400">
            Analyzing workspace telemetry with Adaption Labs AI...
          </div>
        )}

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" /> {error}
            </span>
            {lastPrompt && (
              <button
                type="button"
                onClick={() => ask(lastPrompt)}
                className="inline-flex items-center gap-1 rounded border border-rose-400/40 px-2 py-1 hover:bg-rose-500/20"
              >
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            )}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about connected hosts, Windows service errors, IPC, or incidents..."
          className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm focus:border-cyan-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" /> Ask
        </button>
      </form>
    </div>
  );
}
