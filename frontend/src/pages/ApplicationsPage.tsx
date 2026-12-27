import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Globe } from 'lucide-react';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { AddMachineCard } from '../components/machines/AddMachineCard';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../components/ui/ExecutiveUI';

export type RegisteredAppRecord = {
  id: string;
  applicationId: string;
  displayName: string;
  agentId?: string;
  target?: string;
  endpointUrl?: string;
  status?: string;
  enabled?: boolean;
};

export function ApplicationsPage() {
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [apps, setApps] = useState<RegisteredAppRecord[]>([]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', activeWorkspace.org.id, 'applications'), limit(50)),
      (s) => {
        const rows = s.docs.map((d) => ({ id: d.id, ...d.data() })) as RegisteredAppRecord[];
        setApps(filterByAssignedSystems(rows, activeWorkspace));
      }
    );
    return registerListener(unsub);
  }, [activeWorkspace, registerListener]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Applications & Services"
        title="Monitored Applications"
        description="Real host-bound HTTP/HTTPS endpoints, TCP probes, databases, and Windows/Linux services."
      />

      {permissions?.canManageOrgSettings && <AddMachineCard />}

      <SectionCard
        title={`Registered Applications (${apps.length})`}
        subtitle="Applications monitored locally by enrolled Rust agents"
      >
        {apps.length === 0 ? (
          <EmptyState
            title="No applications registered"
            description="Enroll a machine above and register its watched services or HTTP/TCP health checks."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {apps.map((app) => (
              <div
                key={app.id}
                className="rounded-xl border border-[#E5E7EB] bg-[#F5F7FA] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E8F5E9] text-[#4CAF4F]">
                      <Globe className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-[#263238]">
                        {app.displayName || app.applicationId || app.id}
                      </h3>
                      <p className="text-xs text-[#717171]">{app.endpointUrl || app.target || app.agentId || 'Host service'}</p>
                    </div>
                  </div>
                  <StatusIndicator
                    tone={app.status === 'healthy' ? 'healthy' : app.status === 'degraded' ? 'warning' : 'neutral'}
                    label={app.status || 'active'}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
