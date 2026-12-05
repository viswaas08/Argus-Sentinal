import { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { AlertTriangle, Bot, Check, Search, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { analyzeIncidentWithAI, decideRecoveryPlan, type IncidentAIAnalysis } from '../services/aiClient';

export function IncidentsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [plans, setPlans] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [aiAnalyses, setAiAnalyses] = useState<Record<string, IncidentAIAnalysis & { analysisStatus?: string; model?: string; provider?: string }>>({});
  const [verifications, setVerifications] = useState<Record<string, Record<string, unknown>>>({});
  const [aiBusyId, setAiBusyId] = useState<string | null>(null);
  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(
      query(
        collection(db, 'organizations', orgId, 'incidents'),
        orderBy('priorityScore', 'desc'),
        limit(50)
      ),
      (s) => setIncidents(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recovery_plans'), limit(50)),
      (s) => setPlans(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'ai_analyses'), limit(50)),
      (s) => {
        const next: Record<string, IncidentAIAnalysis & { analysisStatus?: string; model?: string; provider?: string }> = {};
        for (const d of s.docs) {
          const data = d.data() as IncidentAIAnalysis & { incidentId?: string; analysisStatus?: string; model?: string; provider?: string };
          next[data.incidentId || d.id] = data;
        }
        setAiAnalyses(next);
      }
    );
    const u4 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'verification_results'), limit(50)),
      (s) => {
        const next: Record<string, Record<string, unknown>> = {};
        for (const d of s.docs) {
          const data = d.data() as Record<string, unknown>;
          if (data.planId) next[String(data.planId)] = data;
        }
        setVerifications(next);
      }
    );

    registerListener(u1);
    registerListener(u2);
    registerListener(u3);
    registerListener(u4);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [activeWorkspace, registerListener]);

  const updateIncidentStatus = async (incidentId: string, nextStatus: string) => {
    if (!activeWorkspace || !user || !db) return;
    const orgId = activeWorkspace.org.id;
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'organizations', orgId, 'incidents', incidentId), {
      status: nextStatus,
      updatedAt: now,
    });
    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: `incident.${nextStatus}`,
      targetType: 'incident',
      targetId: incidentId,
      details: {},
      createdAt: now,
    });
  };

  const handleDecision = async (plan: Record<string, unknown>, approve: boolean) => {
    if (!activeWorkspace || !user || !permissions.canApproveRecovery) return;
    const planId = String(plan.id);
    if (decisionBusyId === planId) return;
    setAiError(null);
    setDecisionBusyId(planId);
    try {
      const res = await decideRecoveryPlan(user, activeWorkspace.org.id, planId, approve);
      setPlans((prev) => prev.map((p) => (String(p.id) === planId ? { ...p, ...res.plan } : p)));
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'Transactional recovery decision failed');
    } finally {
      setDecisionBusyId(null);
    }
  };

  const handleAnalyzeWithAI = async (inc: Record<string, unknown>) => {
    if (!user || !activeWorkspace) return;
    const incId = String(inc.id);
    setAiError(null);
    setAiBusyId(incId);
    try {
      const { analysis } = await analyzeIncidentWithAI(user, activeWorkspace.org.id, inc);
      setAiAnalyses((prev) => ({ ...prev, [incId]: analysis }));
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'AI incident analysis failed');
    } finally {
      setAiBusyId(null);
    }
  };

  const filtered = incidents.filter((inc) => {
    const matchesSearch = `${inc.anomalyType || ''} ${inc.target || ''} ${inc.rootCauseSummary || ''}`
      .toLowerCase()
      .includes(search.toLowerCase());
    const matchesSev = severityFilter === 'all' || inc.priorityBand === severityFilter;
    const matchesStatus = statusFilter === 'all' || (inc.status || 'open') === statusFilter;
    return matchesSearch && matchesSev && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Incident Command Center</h1>
        <p className="text-sm text-slate-400">
          Deterministic priority scoring (P = 0.40S + 0.35B + 0.25U), investigation, and
          human-gated recovery.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search incidents by target or type..."
            className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
        >
          <option value="all">All Severities</option>
          <option value="P1">P1</option>
          <option value="P2">P2</option>
          <option value="P3">P3</option>
          <option value="P4">P4</option>
          <option value="P5">P5</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
        >
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="investigating">Investigating</option>
          <option value="resolved">Resolved</option>
        </select>
      </div>

      <div className="space-y-4">
        {filtered.map((inc) => {
          const plan = plans.find((p) => p.incidentId === inc.id);
          const status = String(inc.status || 'open');
          return (
            <div key={String(inc.id)} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                  <span className="rounded bg-rose-500/20 px-2 py-0.5 text-xs font-bold text-rose-300">
                    {String(inc.priorityBand || 'P3')} ({String(inc.priorityScore || '—')})
                  </span>
                  <h2 className="font-semibold">
                    {String(inc.anomalyType)} on {String(inc.target)}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">{status}</span>
                  {status !== 'investigating' && status !== 'resolved' && (
                    <button
                      type="button"
                      onClick={() => updateIncidentStatus(String(inc.id), 'investigating')}
                      className="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
                    >
                      Investigate
                    </button>
                  )}
                  {status !== 'resolved' && (
                    <button
                      type="button"
                      onClick={() => updateIncidentStatus(String(inc.id), 'resolved')}
                      className="rounded border border-emerald-500/40 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10"
                    >
                      Resolve
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={aiBusyId === String(inc.id)}
                    onClick={() => handleAnalyzeWithAI(inc)}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/40 px-2 py-1 text-xs text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-50"
                  >
                    <Bot className="h-3 w-3" />
                    {aiBusyId === String(inc.id) ? 'Analyzing...' : 'Analyze with AI'}
                  </button>
                </div>
              </div>

              {aiError && (
                <p className="mt-2 text-xs text-rose-300">{aiError}</p>
              )}

              {aiAnalyses[String(inc.id)] && (
                <div className="mt-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-cyan-300">
                    <span>AI Incident Intelligence (Advisory)</span>
                    <span>
                      Confidence: {Math.round(aiAnalyses[String(inc.id)].confidence_level * 100)}%
                    </span>
                  </div>
                  <p className="text-slate-200">{aiAnalyses[String(inc.id)].incident_summary}</p>
                  <p className="text-slate-300">
                    <strong>Probable Root Cause:</strong>{' '}
                    {aiAnalyses[String(inc.id)].probable_root_cause}
                  </p>
                  {aiAnalyses[String(inc.id)].confirmed_facts.length > 0 && (
                    <p className="text-emerald-300">
                      <strong>Confirmed Facts:</strong>{' '}
                      {aiAnalyses[String(inc.id)].confirmed_facts.join('; ')}
                    </p>
                  )}
                  {aiAnalyses[String(inc.id)].ai_hypotheses.length > 0 && (
                    <p className="text-amber-300">
                      <strong>AI Hypotheses:</strong>{' '}
                      {aiAnalyses[String(inc.id)].ai_hypotheses.join('; ')}
                    </p>
                  )}
                  <p className="text-slate-300">
                    <strong>Recommended Remediation:</strong>{' '}
                    {aiAnalyses[String(inc.id)].recommended_remediation}
                  </p>
                </div>
              )}

              <p className="mt-2 text-xs text-slate-300">
                {String(inc.rootCauseSummary || inc.priorityReason || 'Investigating evidence...')}
              </p>

              {plan && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                  <div className="space-y-1">
                    <span className="font-semibold text-cyan-300">
                      Proposed: {String(plan.action)}({String(plan.target)})
                    </span>
                    <p className="text-slate-400">
                      Status: {String(plan.status)} • Risk: {String(plan.risk)}
                      {Boolean(plan.decidedByUid) && ` • Decided by ${String(plan.decidedByUid)}`}
                    </p>
                    {verifications[String(plan.id)] && (
                      <p className="text-emerald-300">
                        Verification: {String(verifications[String(plan.id)].outcome)} (verified{' '}
                        {String(verifications[String(plan.id)].verifiedAt || '')})
                      </p>
                    )}
                  </div>
                  {plan.status === 'pending_approval' && permissions.canApproveRecovery && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={decisionBusyId === String(plan.id)}
                        onClick={() => handleDecision(plan, true)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={decisionBusyId === String(plan.id)}
                        onClick={() => handleDecision(plan, false)}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-3 py-1.5 text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
            No incidents match the current filters.
          </div>
        )}
      </div>
    </div>
  );
}
