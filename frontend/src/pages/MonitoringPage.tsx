import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Activity } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

export function MonitoringPage() {
  const { activeWorkspace, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [summaries, setSummaries] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'agents'), limit(100)),
      (s) =>
        setAgents(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() })),
            activeWorkspace
          )
        )
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'telemetrySummaries'), limit(50)),
      (s) => setSummaries(s.docs.map((d) => ({ id: d.id, ...d.data() })))
    );

    registerListener(u1);
    registerListener(u2);
    return () => {
      u1();
      u2();
    };
  }, [activeWorkspace, registerListener]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Live Telemetry"
        title="Fleet & Hybrid Sync Monitoring"
        description="15-second local SQLite sampling, 2-minute heartbeats, immediate critical alerts, and 2-hour telemetry summaries."
      />

      <SectionCard title={`Monitored Hosts (${agents.length})`} subtitle="Live connection and sync health">
        {agents.length === 0 ? (
          <EmptyState
            title="No hosts reporting"
            description="Once an enrolled Rust agent connects, its heartbeat and 2-hour telemetry summaries appear here."
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {agents.map((a) => (
              <div key={String(a.id)} className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E8F5E9] text-[#4CAF4F]">
                    <Activity className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#263238]">{String(a.name || a.hostname || a.id)}</p>
                    <p className="text-xs text-[#717171]">
                      {String(a.osVersion || 'Unknown OS')} · v{String(a.agentVersion || '1.0.10')}
                    </p>
                  </div>
                </div>
                <StatusIndicator
                  tone={a.status === 'ready' ? 'healthy' : a.status === 'offline' ? 'critical' : 'warning'}
                  label={String(a.status || 'pending')}
                />
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title={`2-Hour Telemetry Summaries (${summaries.length})`} subtitle="Aggregated fleet metrics synced on the 2-hour cadence">
        {summaries.length === 0 ? (
          <EmptyState
            title="No 2-hour summaries synced yet"
            description="Rust agents buffer 15s samples locally in SQLite and sync aggregated summaries every 2 hours."
          />
        ) : (
          <div className="space-y-2 text-xs">
            {summaries.map((sum) => (
              <div key={String(sum.id)} className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#F5F7FA] px-3 py-2">
                <span className="font-semibold text-[#263238]">{String(sum.agentId || sum.id)}</span>
                <span className="text-[#4D4D4D]">
                  Avg CPU: <strong>{Number(sum.avgCpu || 0).toFixed(1)}%</strong> · Avg RAM:{' '}
                  <strong>{Number(sum.avgMemory || 0).toFixed(1)}%</strong>
                </span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
