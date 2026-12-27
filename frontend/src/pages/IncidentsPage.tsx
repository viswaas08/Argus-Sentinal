import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { AlertTriangle, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { explainIncidentApi } from '../services/backendApi';
import {
  IntegratedRecoveryWorkflow,
  type IntegratedRecoveryIncident,
} from '../components/recovery/IntegratedRecoveryWorkflow';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

export function IncidentsPage() {
  const { user } = useAuth();
  const { activeWorkspace, registerListener } = useTenant();
  const [incidents, setIncidents] = useState<IntegratedRecoveryIncident[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'active' | 'resolved' | 'all'>('active');
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', activeWorkspace.org.id, 'incidents'), limit(100)),
      (s) => {
        const rows = s.docs.map((d) => ({ id: d.id, ...d.data() })) as IntegratedRecoveryIncident[];
        setIncidents(filterByAssignedSystems(rows, activeWorkspace));
      }
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const filtered = useMemo(() => {
    return incidents.filter((inc) => {
      if (statusFilter === 'active') return inc.status !== 'resolved';
      if (statusFilter === 'resolved') return inc.status === 'resolved';
      return true;
    });
  }, [incidents, statusFilter]);

  const selected = filtered.find((i) => i.id === selectedId) || filtered[0] || null;

  const handleExplain = async () => {
    if (!user || !activeWorkspace || !selected) return;
    setAiBusy(true);
    setAiExplanation(null);
    try {
      const res = await explainIncidentApi(user, activeWorkspace.org.id, selected.id);
      setAiExplanation(res.explanation);
    } catch (err) {
      setAiExplanation(err instanceof Error ? err.message : 'AI explanation unavailable.');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Incidents & Recovery"
        description="Immediate host-detected incidents, advisory AI root-cause investigation, and 7-stage verified recovery."
      />

      <div className="flex gap-2">
        {(['active', 'resolved', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setStatusFilter(f)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${
              statusFilter === f
                ? 'bg-orange-500/15 text-[#F97316]'
                : 'border border-[#262B36] bg-[#161920] text-slate-400'
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <SectionCard title="Incident Queue">
          <EmptyState
            title="No incidents matching filter"
            description="Local intelligence engines on enrolled Rust agents report critical incidents here immediately."
          />
        </SectionCard>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-5">
            {filtered.map((inc) => (
              <button
                key={inc.id}
                type="button"
                onClick={() => {
                  setSelectedId(inc.id);
                  setAiExplanation(null);
                }}
                className={`w-full rounded-xl border p-4 text-left transition ${
                  selected?.id === inc.id
                    ? 'border-[#F97316] bg-orange-500/10'
                    : 'border-[#262B36] bg-[#161920] hover:bg-[#1E222B]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-100">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    {inc.title || inc.target || inc.id}
                  </span>
                  <StatusIndicator
                    tone={inc.status === 'resolved' ? 'healthy' : 'critical'}
                    label={inc.status || 'open'}
                  />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Host: {inc.agentId || inc.applicationId || '-'} · Severity: {inc.severity || 'P2'}
                </p>
              </button>
            ))}
          </div>

          <div className="space-y-4 lg:col-span-7">
            {selected && (
              <>
                <IntegratedRecoveryWorkflow incident={selected} />
                <SectionCard
                  title="Advisory AI Investigation"
                  subtitle="AI explains observed evidence; it never executes or approves host commands"
                  action={
                    <button
                      type="button"
                      disabled={aiBusy}
                      onClick={handleExplain}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#263238] hover:bg-[#F5F7FA] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#4CAF4F]" />
                      {aiBusy ? 'Analyzing...' : 'Explain Incident'}
                    </button>
                  }
                >
                  {aiExplanation ? (
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#4D4D4D]">
                      {aiExplanation}
                    </p>
                  ) : (selected as unknown as { aiNote?: { summary?: string; rootCause?: string; recommendedAction?: string } }).aiNote ? (
                    <div className="space-y-1.5 text-xs leading-relaxed text-[#4D4D4D]">
                      <p>
                        <strong>Summary:</strong>{' '}
                        {(selected as unknown as { aiNote: { summary?: string } }).aiNote.summary}
                      </p>
                      <p>
                        <strong>Root Cause:</strong>{' '}
                        {(selected as unknown as { aiNote: { rootCause?: string } }).aiNote.rootCause}
                      </p>
                      <p>
                        <strong>Recommended Action:</strong>{' '}
                        {(selected as unknown as { aiNote: { recommendedAction?: string } }).aiNote.recommendedAction}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-[#717171]">
                      Click Explain Incident to request an advisory root-cause summary from the backend AI service.
                    </p>
                  )}
                </SectionCard>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
