import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Download, Search } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { EmptyState, PageHeader, SectionCard } from '../components/ui/ExecutiveUI';

export function DiagnosticsPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [reports, setReports] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', activeWorkspace.org.id, 'diagnosticReports'), limit(50)),
      (s) => setReports(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const filtered = useMemo(() => {
    if (!search.trim()) return reports;
    const q = search.toLowerCase();
    return reports.filter(
      (r) =>
        String(r.summary || '').toLowerCase().includes(q) ||
        String(r.agentId || '').toLowerCase().includes(q)
    );
  }, [reports, search]);

  const downloadBundle = (report: Record<string, unknown>) => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `argus-diagnostic-${String(report.id)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Logs & Diagnostics"
        description="Incident-triggered and on-demand diagnostic bundles uploaded by Rust host agents."
      />

      <SectionCard title={`Diagnostic Bundles (${filtered.length})`}>
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#717171]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by agent ID or summary..."
            className="w-full rounded-md border border-[#E5E7EB] bg-[#F5F7FA] py-2 pl-9 pr-3 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="No diagnostic bundles uploaded"
            description="Diagnostic bundles are uploaded automatically on critical incidents or on demand from a host."
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {filtered.map((rep) => (
              <div key={String(rep.id)} className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-semibold text-[#263238]">{String(rep.summary || rep.id)}</p>
                  <p className="text-xs text-[#717171]">Host: {String(rep.agentId || 'unknown')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBundle(rep)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#263238] hover:bg-[#F5F7FA]"
                >
                  <Download className="h-3.5 w-3.5 text-[#4CAF4F]" /> Export JSON
                </button>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
