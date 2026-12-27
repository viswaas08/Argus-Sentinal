import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Search, Server } from 'lucide-react';
import { useTenant } from '../../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../../lib/firebase';
import { filterByAssignedSystems } from '../../lib/permissions';
import { AddMachineCard } from '../../components/machines/AddMachineCard';
import { EmptyState, PageHeader, SectionCard, StatusIndicator } from '../../components/ui/ExecutiveUI';

export function FleetPage() {
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const [agents, setAgents] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'offline' | 'pending' | 'revoked'>('all');

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    const unsub = onSnapshot(
      query(collection(db, 'organizations', orgId, 'agents'), limit(100)),
      (s) =>
        setAgents(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() })),
            activeWorkspace
          )
        )
    );
    registerListener(unsub);
    return () => unsub();
  }, [activeWorkspace, registerListener]);

  const filtered = useMemo(() => {
    return agents.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        String(a.name || '').toLowerCase().includes(q) ||
        String(a.hostname || '').toLowerCase().includes(q) ||
        String(a.id).toLowerCase().includes(q)
      );
    });
  }, [agents, search, statusFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Infrastructure Fleet"
        title="Managed Machines"
        description="Enroll Windows & Linux hosts, inspect live agent status, and manage watched services."
      />

      {permissions?.canManageOrgSettings && <AddMachineCard />}

      <SectionCard
        title={`Fleet Inventory (${filtered.length})`}
        subtitle="Click any machine to inspect hardware metrics, processes, services, logs, and recovery"
      >
        <div className="mb-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#717171]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search machine name, hostname, or ID..."
              className="w-full rounded-md border border-[#E5E7EB] bg-[#F5F7FA] py-2 pl-9 pr-3 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter machine status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm text-[#263238] focus:border-[#4CAF4F] focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="ready">Online (ready)</option>
            <option value="offline">Offline</option>
            <option value="pending">Pending enrollment</option>
            <option value="revoked">Revoked</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="No matching machines"
            description="Generate an enrollment code above and paste it into Connection Center or the Rust agent installer."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E5E7EB] text-xs uppercase text-[#717171]">
                <tr>
                  <th className="py-2.5 pr-4">Machine</th>
                  <th className="py-2.5 pr-4">OS</th>
                  <th className="py-2.5 pr-4">Agent</th>
                  <th className="py-2.5 pr-4">Environment</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {filtered.map((m) => (
                  <tr key={String(m.id)} className="hover:bg-[#F5F7FA]">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E8F5E9] text-[#4CAF4F]">
                          <Server className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="font-semibold text-[#263238]">{String(m.name || m.id)}</p>
                          <p className="text-xs text-[#717171]">{String(m.hostname || m.id)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#4D4D4D]">{String(m.osVersion || 'Pending')}</td>
                    <td className="py-3 pr-4 text-xs text-[#4D4D4D]">v{String(m.agentVersion || '1.0.10')}</td>
                    <td className="py-3 pr-4 text-xs text-[#4D4D4D]">{String(m.environment || 'Production')}</td>
                    <td className="py-3 pr-4">
                      <StatusIndicator
                        tone={
                          m.status === 'ready'
                            ? 'healthy'
                            : m.status === 'offline' || m.status === 'revoked'
                            ? 'critical'
                            : 'warning'
                        }
                        label={String(m.status || 'pending')}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        to={`/app/fleet/${String(m.id)}`}
                        className="rounded-md bg-[#E8F5E9] px-3 py-1 text-xs font-semibold text-[#2E7D32] hover:bg-[#4CAF4F] hover:text-white"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
