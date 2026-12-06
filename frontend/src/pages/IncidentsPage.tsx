import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Maximize2,
  Minimize2,
  Search,
  Server,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { filterByAssignedSystems } from '../lib/permissions';
import { analyzeIncidentWithAI, type IncidentAIAnalysis } from '../services/aiClient';
import { getAiWorkerUrl } from '../services/ai/workerAiClient';
import {
  markIncidentSolvedByEngineer,
  reprioritizeIncidentWithAdaptationAi,
  resolveIncidentAndRestoreSimulator,
} from '../services/intelligence/incidentRecorder';
import {
  browserMonitoringScheduler,
  type SchedulerStatus,
} from '../services/monitoring/scheduler';
import type { SimApplicationRecord } from './ApplicationsPage';
import { IntegratedRecoveryWorkflow } from '../components/recovery/IntegratedRecoveryWorkflow';
import { AiAttributionTag } from '../components/ui/AiAttributionTag';
import { EmptyState, PageHeader, StatusIndicator } from '../components/ui/ExecutiveUI';

type WorkspaceTab = 'overview' | 'analysis' | 'recovery' | 'activity';

const SEVERITY_RANK: Record<string, number> = {
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
  P5: 5,
};

function toMillis(raw: unknown): number {
  if (!raw) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  }
  return 0;
}

function compareIncidentsByPriority(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const resA = String(a.status || 'open') === 'resolved' ? 1 : 0;
  const resB = String(b.status || 'open') === 'resolved' ? 1 : 0;
  if (resA !== resB) return resA - resB;
  const rankA = SEVERITY_RANK[String(a.priorityBand || 'P3')] ?? 5;
  const rankB = SEVERITY_RANK[String(b.priorityBand || 'P3')] ?? 5;
  if (rankA !== rankB) return rankA - rankB;
  const scoreA = Number(a.priorityScore ?? 0);
  const scoreB = Number(b.priorityScore ?? 0);
  if (scoreB !== scoreA) return scoreB - scoreA;
  return toMillis(b.lastSeenAt || b.createdAt) - toMillis(a.lastSeenAt || a.createdAt);
}

function priorityBadgeClass(band: string) {
  switch (band) {
    case 'P1':
      return 'border-[#C44747]/40 bg-[#C44747]/10 text-[#C44747]';
    case 'P2':
      return 'border-[#B7791F]/40 bg-[#B7791F]/10 text-[#B7791F]';
    case 'P3':
      return 'border-[#54799F]/40 bg-[#54799F]/10 text-[#344B67]';
    case 'P4':
      return 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]';
    default:
      return 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]';
  }
}

function lifecycleLabel(status: string) {
  switch (status) {
    case 'assigned_to_engineer':
      return 'Assigned to Engineer';
    case 'investigating':
      return 'Investigating';
    case 'resolved':
      return 'Resolved';
    default:
      return 'Open';
  }
}

function lifecycleTone(status: string) {
  switch (status) {
    case 'resolved':
      return 'healthy' as const;
    case 'assigned_to_engineer':
    case 'investigating':
      return 'warning' as const;
    default:
      return 'critical' as const;
  }
}

function timeAgo(raw: unknown): string {
  const ts = toMillis(raw);
  if (!ts) return '—';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

export function IncidentsPage() {
  const { user } = useAuth();
  const { activeWorkspace, permissions, registerListener } = useTenant();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const navState =
    (location.state as {
      incidentId?: string;
      applicationId?: string;
      actionId?: string;
      tab?: WorkspaceTab;
    } | null) || null;

  const [incidents, setIncidents] = useState<Record<string, unknown>[]>([]);
  const [apps, setApps] = useState<SimApplicationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [executions, setExecutions] = useState<Record<string, unknown>[]>([]);
  const [verifications, setVerifications] = useState<Record<string, unknown>[]>([]);
  const [aiAnalyses, setAiAnalyses] = useState<Record<string, IncidentAIAnalysis>>({});

  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [expandedDeviceStatus, setExpandedDeviceStatus] = useState<Record<string, boolean>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const [selectedId, setSelectedId] = useState<string | null>(
    () => navState?.incidentId || searchParams.get('incidentId') || null
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    () =>
      navState?.tab ||
      (searchParams.get('tab') as WorkspaceTab) ||
      (location.pathname.includes('command-center') || location.pathname.includes('recovery')
        ? 'recovery'
        : 'overview')
  );
  const [expandedWorkspace, setExpandedWorkspace] = useState(false);

  const [manualReason, setManualReason] = useState('');
  const [aiBusyId, setAiBusyId] = useState<string | null>(null);
  const [priorityBusyId, setPriorityBusyId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const workerConfigured = Boolean(getAiWorkerUrl());
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus>(() =>
    browserMonitoringScheduler.getStatus()
  );

  useEffect(() => browserMonitoringScheduler.subscribe(setSchedulerStatus), []);

  useEffect(() => {
    if (navState?.incidentId) setSelectedId(navState.incidentId);
    if (navState?.tab) setActiveTab(navState.tab);
  }, [navState?.incidentId, navState?.tab]);

  useEffect(() => {
    if (!activeWorkspace || !isFirebaseConfigured || !db) return;
    const orgId = activeWorkspace.org.id;
    setLoadError(null);
    const onSnapErr = (err: Error) => setLoadError(err.message);

    const u1 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'incidents'), orderBy('createdAt', 'desc'), limit(75)),
      (s) =>
        setIncidents(
          filterByAssignedSystems(
            s.docs
              .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
              .sort(compareIncidentsByPriority),
            activeWorkspace
          )
        ),
      onSnapErr
    );
    const u2 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'applications'), limit(30)),
      (s) =>
        setApps(
          filterByAssignedSystems(
            s.docs.map((d) => ({ id: d.id, ...d.data() }) as SimApplicationRecord),
            activeWorkspace
          )
        ),
      onSnapErr
    );
    const u3 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'ai_analyses'), limit(50)),
      (s) => {
        const next: Record<string, IncidentAIAnalysis> = {};
        for (const d of s.docs) {
          const data = d.data() as IncidentAIAnalysis & { incidentId?: string };
          next[data.incidentId || d.id] = data;
        }
        setAiAnalyses(next);
      },
      onSnapErr
    );
    const u4 = permissions.canViewAuditLogs
      ? onSnapshot(
          query(collection(db, 'organizations', orgId, 'audit_logs'), orderBy('createdAt', 'desc'), limit(60)),
          (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
          onSnapErr
        )
      : () => {};
    const u5 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'recoveryExecutions'), orderBy('createdAt', 'desc'), limit(40)),
      (s) => setExecutions(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onSnapErr
    );
    const u6 = onSnapshot(
      query(collection(db, 'organizations', orgId, 'verificationResults'), orderBy('createdAt', 'desc'), limit(40)),
      (s) => setVerifications(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onSnapErr
    );

    [u1, u2, u3, u4, u5, u6].forEach(registerListener);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
    };
  }, [activeWorkspace, permissions.canViewAuditLogs, registerListener]);

  const updateIncidentStatus = async (
    inc: Record<string, unknown>,
    nextStatus: 'investigating' | 'resolved' | 'assigned_to_engineer',
    reasonText?: string
  ) => {
    if (!activeWorkspace || !user || !db) return;
    const orgId = activeWorkspace.org.id;
    const incidentId = String(inc.id);
    const applicationId = String(inc.applicationId || inc.agentId || '');
    const now = new Date().toISOString();

    if (nextStatus === 'resolved') {
      await resolveIncidentAndRestoreSimulator({
        orgId,
        incidentId,
        applicationId: applicationId || undefined,
        actorUid: user.uid,
        resolutionReason: reasonText?.trim() || 'Manual resolution',
      });
      setManualReason('');
    } else if (nextStatus === 'assigned_to_engineer') {
      await markIncidentSolvedByEngineer({
        orgId,
        incidentId,
        applicationId: applicationId || undefined,
        actorUid: user.uid,
      });
    } else {
      await updateDoc(doc(db, 'organizations', orgId, 'incidents', incidentId), {
        status: nextStatus,
        updatedAt: now,
      });
    }

    await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
      orgId,
      actorUid: user.uid,
      actorRole: activeWorkspace.role,
      action: `incident.${nextStatus}`,
      targetType: 'incident',
      targetId: incidentId,
      details: reasonText ? { reason: reasonText.trim() } : {},
      createdAt: now,
    });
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

  const handleReprioritize = async (inc: Record<string, unknown>) => {
    if (!activeWorkspace) return;
    const incId = String(inc.id);
    setAiError(null);
    setPriorityBusyId(incId);
    try {
      await reprioritizeIncidentWithAdaptationAi(activeWorkspace.org.id, inc);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'Adaptation AI prioritization failed');
    } finally {
      setPriorityBusyId(null);
    }
  };

  // Active (non-resolved) severity counters matching the board
  const activeOnly = useMemo(
    () => incidents.filter((i) => String(i.status || 'open') !== 'resolved'),
    [incidents]
  );
  const counts = useMemo(
    () => ({
      P1: activeOnly.filter((i) => i.priorityBand === 'P1').length,
      P2: activeOnly.filter((i) => i.priorityBand === 'P2').length,
      P3: activeOnly.filter((i) => i.priorityBand === 'P3').length,
      P4: activeOnly.filter((i) => i.priorityBand === 'P4').length,
      P5: activeOnly.filter((i) => !['P1', 'P2', 'P3', 'P4'].includes(String(i.priorityBand || ''))).length,
      inProgress: activeOnly.filter(
        (i) => i.status === 'investigating' || i.status === 'assigned_to_engineer'
      ).length,
      resolved: incidents.filter((i) => i.status === 'resolved').length,
    }),
    [activeOnly, incidents]
  );

  const uniqueSources = useMemo(
    () =>
      Array.from(
        new Set(
          incidents
            .map((i) => String(i.applicationId || i.agentId || i.target || ''))
            .filter(Boolean)
        )
      ),
    [incidents]
  );

  const filtered = useMemo(() => {
    return incidents
      .filter((inc) => {
        const srcKey = String(inc.applicationId || inc.agentId || inc.target || '');
        const matchesSearch = `${inc.anomalyType || ''} ${inc.title || ''} ${srcKey} ${
          inc.target || ''
        } ${inc.rootCauseSummary || ''}`
          .toLowerCase()
          .includes(search.toLowerCase());
        const band = String(inc.priorityBand || 'P3');
        const matchesSev = severityFilter === 'all' || band === severityFilter;
        const st = String(inc.status || 'open');
        const matchesStatus =
          statusFilter === 'all' ||
          (statusFilter === 'active'
            ? st !== 'resolved'
            : statusFilter === 'in_progress'
            ? st === 'investigating' || st === 'assigned_to_engineer'
            : st === statusFilter);
        const matchesSource = sourceFilter === 'all' || srcKey === sourceFilter;
        return matchesSearch && matchesSev && matchesStatus && matchesSource;
      })
      .sort(compareIncidentsByPriority);
  }, [incidents, search, severityFilter, statusFilter, sourceFilter]);

  // Device-wise grouping keyed by real source/applicationId + target identity
  const deviceGroups = useMemo(() => {
    const groups: Record<
      string,
      {
        groupKey: string;
        sourceKey: string;
        app: SimApplicationRecord | null;
        displayName: string;
        platformLabel: string;
        incidents: Array<Record<string, unknown>>;
      }
    > = {};

    for (const inc of filtered) {
      const appKey = String(inc.applicationId || inc.agentId || '');
      const targetKey = String(inc.target || '');
      const sourceKey = appKey || targetKey || 'Other';
      const groupKey = `${appKey || 'unknown'}:${targetKey || sourceKey}`;
      if (!groups[groupKey]) {
        const app =
          apps.find(
            (a) =>
              a.applicationId === sourceKey ||
              a.id === sourceKey ||
              (a.displayName && a.displayName === targetKey)
          ) || null;
        groups[groupKey] = {
          groupKey,
          sourceKey,
          app,
          displayName: String(app?.displayName || inc.target || sourceKey),
          platformLabel:
            app?.connectionType === 'firestore_db' || !app?.connectionType
              ? 'Simulation'
              : 'Endpoint / Agent',
          incidents: [],
        };
      }
      groups[groupKey].incidents.push(inc);
    }

    return Object.values(groups)
      .map((g) => ({
        ...g,
        incidents: [...g.incidents].sort(compareIncidentsByPriority),
      }))
      .sort((a, b) => {
        const topA = a.incidents[0];
        const topB = b.incidents[0];
        if (!topA || !topB) return 0;
        return compareIncidentsByPriority(topA, topB);
      });
  }, [filtered, apps]);

  const selectedIncident = useMemo(
    () => incidents.find((i) => String(i.id) === selectedId) || null,
    [incidents, selectedId]
  );

  const hasActiveFilters = Boolean(
    search || severityFilter !== 'all' || statusFilter !== 'active' || sourceFilter !== 'all'
  );

  const selectIncident = (inc: Record<string, unknown>, tab: WorkspaceTab = 'overview') => {
    const nextId = String(inc.id);
    setSelectedId(nextId);
    setActiveTab(tab);
    setManualReason('');
    setAiError(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('incidentId', nextId);
        next.set('tab', tab);
        return next;
      },
      { replace: false }
    );
  };

  const clearSelection = () => {
    setSelectedId(null);
    setExpandedWorkspace(false);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('incidentId');
        next.delete('tab');
        return next;
      },
      { replace: false }
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="OPERATIONS / INCIDENT RESPONSE"
        title="Incidents & Recovery"
        description="Prioritize infrastructure issues, investigate affected devices, and recover with verified actions."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(() => {
              const hasLiveFirestore = apps.some(
                (a) => a.connectionType === 'firestore_db' && a.enabled !== false
              );
              const isMonitoringLive =
                schedulerStatus.sessionState === 'running' || hasLiveFirestore;
              return (
                <StatusIndicator
                  tone={isMonitoringLive ? 'healthy' : 'neutral'}
                  label={
                    schedulerStatus.sessionState === 'running'
                      ? 'Monitoring: polling'
                      : hasLiveFirestore
                      ? 'Monitoring: live sync'
                      : 'Monitoring: idle'
                  }
                />
              );
            })()}
            <StatusIndicator
              tone={workerConfigured ? 'healthy' : 'neutral'}
              label={workerConfigured ? 'Adaptation AI Ready' : 'Deterministic Fallback'}
            />
          </div>
        }
      />

      {loadError && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-3.5 py-2 text-xs text-[#C44747]">
          Unable to load workspace data: {loadError}
        </div>
      )}

      {/* Compact Priority Summary Strip */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
        {(
          [
            { key: 'P1', label: 'P1 Critical', count: counts.P1, color: 'text-[#C44747]' },
            { key: 'P2', label: 'P2 High', count: counts.P2, color: 'text-[#B7791F]' },
            { key: 'P3', label: 'P3 Medium', count: counts.P3, color: 'text-[#344B67]' },
            { key: 'P4', label: 'P4 Low', count: counts.P4, color: 'text-[#27845A]' },
            { key: 'P5', label: 'P5 Info', count: counts.P5, color: 'text-[#667085]' },
          ] as const
        ).map((tile) => {
          const active = severityFilter === tile.key;
          return (
            <button
              key={tile.key}
              type="button"
              onClick={() => {
                setStatusFilter('active');
                setSeverityFilter(active ? 'all' : tile.key);
              }}
              className={`rounded-lg border px-3 py-2 text-left transition ${
                active
                  ? 'border-[#344B67] bg-[#F5F7FA] ring-1 ring-[#344B67]'
                  : 'border-[#E4E7EC] bg-white hover:border-[#54799F]'
              }`}
            >
              <p className="text-[11px] font-medium text-[#667085]">{tile.label}</p>
              <p className={`mt-0.5 text-lg font-bold tabular-nums ${tile.color}`}>{tile.count}</p>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setSeverityFilter('all');
            setStatusFilter(statusFilter === 'in_progress' ? 'active' : 'in_progress');
          }}
          className={`rounded-lg border px-3 py-2 text-left transition ${
            statusFilter === 'in_progress'
              ? 'border-[#344B67] bg-[#F5F7FA] ring-1 ring-[#344B67]'
              : 'border-[#E4E7EC] bg-white hover:border-[#54799F]'
          }`}
        >
          <p className="text-[11px] font-medium text-[#667085]">In Progress</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-[#B7791F]">{counts.inProgress}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSeverityFilter('all');
            setStatusFilter(statusFilter === 'resolved' ? 'active' : 'resolved');
          }}
          className={`rounded-lg border px-3 py-2 text-left transition ${
            statusFilter === 'resolved'
              ? 'border-[#344B67] bg-[#F5F7FA] ring-1 ring-[#344B67]'
              : 'border-[#E4E7EC] bg-white hover:border-[#27845A]'
          }`}
        >
          <p className="text-[11px] font-medium text-[#667085]">Resolved</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-[#27845A]">{counts.resolved}</p>
        </button>
      </div>

      {/* Compact Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-[#E4E7EC] bg-white p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#667085]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, device, target, or component..."
            className="w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] pl-9 pr-3 py-1.5 text-xs text-[#182230]"
          />
        </div>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          aria-label="Filter by severity"
          className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#182230]"
        >
          <option value="all">All Severities</option>
          <option value="P1">P1 Critical</option>
          <option value="P2">P2 High</option>
          <option value="P3">P3 Medium</option>
          <option value="P4">P4 Low</option>
          <option value="P5">P5 Info</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by lifecycle"
          className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#182230]"
        >
          <option value="active">Active (Open &amp; In Progress)</option>
          <option value="open">Open Only</option>
          <option value="in_progress">Investigating / Assigned</option>
          <option value="resolved">Resolved History</option>
          <option value="all">All Lifecycles</option>
        </select>
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          aria-label="Filter by device"
          className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#182230]"
        >
          <option value="all">All Devices</option>
          {uniqueSources.map((src) => (
            <option key={src} value={src}>
              {src}
            </option>
          ))}
        </select>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setSeverityFilter('all');
              setStatusFilter('active');
              setSourceFilter('all');
            }}
            className="rounded-md border border-[#E4E7EC] px-2.5 py-1.5 text-xs font-medium text-[#344B67] hover:bg-[#F5F7FA]"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Main Split: Per-Device Incident Board (P1 pinned inside each device group) + Selected Incident Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {!expandedWorkspace && (
          <div className={`${selectedIncident ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
            {deviceGroups.length === 0 ? (
              <EmptyState
                title="No matching incidents"
                description="All active sources are nominal or no incidents match the active filters."
              />
            ) : (
              deviceGroups.map((group) => {
                const topBand = String(group.incidents[0]?.priorityBand || 'P3');
                const openInGroup = group.incidents.filter((i) => i.status !== 'resolved').length;
                const p1InGroup = group.incidents.filter(
                  (i) => i.status !== 'resolved' && i.priorityBand === 'P1'
                ).length;
                const isCollapsed = Boolean(collapsedGroups[group.groupKey]);
                const showStatus = Boolean(expandedDeviceStatus[group.groupKey]);
                const canOperateRecovery =
                  permissions.canRequestRecovery || permissions.canApproveRecovery;
                const simRoute =
                  group.sourceKey.includes('kernel')
                    ? '/sim/kernelwatch'
                    : group.sourceKey.includes('windows')
                    ? '/sim/windows-health'
                    : group.sourceKey.includes('infra')
                    ? '/sim/infrapulse'
                    : '/sim/agent';

                return (
                  <section
                    key={group.groupKey}
                    className="rounded-lg border border-[#E4E7EC] bg-white overflow-hidden"
                  >
                    {/* Device Group Header */}
                    <div className="border-b border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [group.groupKey]: !prev[group.groupKey],
                          }))
                        }
                        className="text-left space-y-0.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 text-[#54799F]" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[#54799F]" />
                          )}
                          <Server className="h-4 w-4 text-[#54799F]" />
                          <h3 className="font-display text-sm font-semibold text-[#182230]">
                            {group.displayName}
                          </h3>
                          <span className="rounded border border-[#E4E7EC] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#667085]">
                            {group.platformLabel}
                          </span>
                        </div>
                        <p className="pl-6 text-[11px] text-[#667085]">
                          {openInGroup} open · {p1InGroup} critical · Highest: {topBand} · Last seen{' '}
                          {timeAgo(group.incidents[0]?.lastSeenAt || group.incidents[0]?.createdAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDeviceStatus((prev) => ({
                            ...prev,
                            [group.groupKey]: !prev[group.groupKey],
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded border border-[#E4E7EC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#344B67] hover:bg-[#F5F7FA]"
                      >
                        Device status
                        {showStatus ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </button>
                    </div>

                    {showStatus && (
                      <div className="border-b border-[#E4E7EC] bg-[#F5F7FA] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[#667085]">
                          Source ID: <code className="font-mono text-[#182230]">{group.sourceKey}</code> ·{' '}
                          {group.app?.enabled !== false ? 'API enabled' : 'Disabled'}
                        </span>
                        <div className="flex items-center gap-3">
                          <Link
                            to="/app/monitoring"
                            className="inline-flex items-center gap-1 font-medium text-[#344B67] hover:underline"
                          >
                            <Activity className="h-3 w-3" /> Live Monitoring
                          </Link>
                          <Link
                            to={simRoute}
                            className="inline-flex items-center gap-1 font-medium text-[#344B67] hover:underline"
                          >
                            Open Simulator <ExternalLink className="h-3 w-3" />
                          </Link>
                        </div>
                      </div>
                    )}

                    {/* Compact Incident Rows with Per-Row View Details & Open Recovery */}
                    {!isCollapsed && (
                      <div className="divide-y divide-[#E4E7EC]">
                        {group.incidents.map((inc) => {
                          const incId = String(inc.id);
                          const band = String(inc.priorityBand || 'P3');
                          const score = Number(inc.priorityScore || 0).toFixed(1);
                          const status = String(inc.status || 'open');
                          const evidenceArr = Array.isArray(inc.evidence) ? inc.evidence.map(String) : [];
                          const isSelected = selectedId === incId;
                          const isAiPrioritized = inc.prioritizedBy === 'adaptation_ai';
                          const targetEnabled = group.app ? group.app.enabled !== false : false;
                          const recoveryEligible =
                            status !== 'resolved' && Boolean(group.app) && targetEnabled && canOperateRecovery;
                          const ineligibleReason =
                            status === 'resolved'
                              ? 'Resolved'
                              : !group.app || !targetEnabled
                              ? 'Target offline'
                              : !canOperateRecovery
                              ? 'Permission required'
                              : '';

                          return (
                            <div
                              key={incId}
                              className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition ${
                                isSelected
                                  ? 'bg-[#344B67]/5 ring-inset ring-1 ring-[#344B67]'
                                  : 'hover:bg-[#F5F7FA]'
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${priorityBadgeClass(
                                      band
                                    )}`}
                                  >
                                    {band} · {score}
                                  </span>
                                  <span className="text-sm font-semibold text-[#182230] truncate">
                                    {String(inc.title || inc.anomalyType || 'Incident')}
                                  </span>
                                  <StatusIndicator tone={lifecycleTone(status)} label={lifecycleLabel(status)} />
                                  {isAiPrioritized && <AiAttributionTag kind="ai_prioritized" />}
                                </div>
                                <p className="text-xs text-[#667085] truncate">
                                  {evidenceArr[0] || String(inc.rootCauseSummary || 'Simulated telemetry anomaly')}
                                </p>
                                <p className="font-mono text-[10px] text-[#667085]">
                                  Seen {timeAgo(inc.lastSeenAt || inc.createdAt)}
                                </p>
                              </div>
                              <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => selectIncident(inc, 'overview')}
                                  className="w-full sm:w-auto rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#182230] hover:bg-[#F5F7FA]"
                                >
                                  View details
                                </button>
                                {recoveryEligible ? (
                                  <button
                                    type="button"
                                    onClick={() => selectIncident(inc, 'recovery')}
                                    className="w-full sm:w-auto rounded-md bg-[#344B67] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2a3d54]"
                                  >
                                    Open recovery
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-mono text-[#667085] px-1">
                                    {ineligibleReason}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })
            )}
          </div>
        )}

        {/* Selected Incident Workspace */}
        {selectedIncident && (
          <section
            className={`${
              expandedWorkspace ? 'lg:col-span-12' : 'lg:col-span-5'
            } rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4`}
          >
            {(() => {
              const incId = String(selectedIncident.id);
              const band = String(selectedIncident.priorityBand || 'P3');
              const status = String(selectedIncident.status || 'open');
              const snap = selectedIncident.telemetrySnapshot as Record<string, unknown> | undefined;
              const factors = selectedIncident.priorityFactors as Record<string, unknown> | undefined;
              const evidenceList = Array.isArray(selectedIncident.evidence)
                ? selectedIncident.evidence.map(String)
                : [];
              const incTimeline = auditLogs.filter((l) => String(l.targetId) === incId).slice(0, 12);
              const incExecutions = executions
                .filter((e) => String(e.incidentId) === incId)
                .slice(0, 8);
              const incVerifications = verifications
                .filter((v) => String(v.incidentId) === incId)
                .slice(0, 8);

              return (
                <>
                  {/* Workspace Header */}
                  <div className="border-b border-[#E4E7EC] pb-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${priorityBadgeClass(
                              band
                            )}`}
                          >
                            {band} · {Number(selectedIncident.priorityScore || 0).toFixed(2)}
                          </span>
                          <StatusIndicator tone={lifecycleTone(status)} label={lifecycleLabel(status)} />
                        </div>
                        <h2 className="font-display text-base font-bold text-[#182230]">
                          {String(selectedIncident.title || selectedIncident.anomalyType || 'Incident')}
                        </h2>
                        <p className="font-mono text-[11px] text-[#667085]">
                          {String(selectedIncident.target || selectedIncident.applicationId)} · ID: {incId}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setExpandedWorkspace((v) => !v)}
                          title={expandedWorkspace ? 'Back to device incidents' : 'Expand workspace'}
                          className="rounded border border-[#E4E7EC] p-1.5 text-[#667085] hover:bg-[#F5F7FA]"
                        >
                          {expandedWorkspace ? (
                            <Minimize2 className="h-3.5 w-3.5" />
                          ) : (
                            <Maximize2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={clearSelection}
                          aria-label="Close incident workspace"
                          className="rounded border border-[#E4E7EC] p-1.5 text-[#667085] hover:bg-[#F5F7FA]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {status !== 'resolved' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {status !== 'investigating' && (
                          <button
                            type="button"
                            onClick={() => updateIncidentStatus(selectedIncident, 'investigating')}
                            className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1 text-[11px] font-medium text-[#182230] hover:bg-[#E4E7EC]"
                          >
                            Acknowledge / Investigate
                          </button>
                        )}
                        {status !== 'assigned_to_engineer' && (
                          <button
                            type="button"
                            onClick={() => updateIncidentStatus(selectedIncident, 'assigned_to_engineer')}
                            className="inline-flex items-center gap-1 rounded border border-[#B7791F]/40 bg-[#B7791F]/10 px-2.5 py-1 text-[11px] font-medium text-[#B7791F]"
                          >
                            <UserCheck className="h-3 w-3" /> Assign to Engineer
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 4 Workspace Tabs */}
                  <div className="flex flex-wrap gap-1 border-b border-[#E4E7EC] pb-2">
                    {(
                      [
                        { id: 'overview', label: 'Overview' },
                        { id: 'analysis', label: 'Analysis & Evidence' },
                        { id: 'recovery', label: 'Recovery' },
                        { id: 'activity', label: 'Activity & Verification' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(t.id);
                          setSearchParams(
                            (prev) => {
                              const next = new URLSearchParams(prev);
                              next.set('tab', t.id);
                              return next;
                            },
                            { replace: true }
                          );
                        }}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === t.id
                            ? 'bg-[#344B67] text-white'
                            : 'text-[#667085] hover:bg-[#F5F7FA] hover:text-[#182230]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {aiError && (
                    <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 px-3 py-2 text-xs text-[#C44747]">
                      {aiError}
                    </div>
                  )}

                  {/* Tab 1: Overview */}
                  {activeTab === 'overview' && (
                    <div className="space-y-4 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <AiAttributionTag kind="deterministic" extraLabel="Detection" />
                        {selectedIncident.prioritizedBy === 'adaptation_ai' ? (
                          <AiAttributionTag kind="ai_prioritized" />
                        ) : (
                          <AiAttributionTag kind="deterministic" extraLabel="Priority" />
                        )}
                        {aiAnalyses[incId] && <AiAttributionTag kind="ai_analyzed" />}
                        {!workerConfigured && <AiAttributionTag kind="ai_unavailable" />}
                      </div>

                      <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3 space-y-1">
                        <p className="font-semibold text-[#182230]">Summary</p>
                        <p className="text-[#667085]">
                          {String(
                            selectedIncident.rootCauseSummary ||
                              selectedIncident.title ||
                              'Automated telemetry anomaly detected.'
                          )}
                        </p>
                        <p className="font-mono text-[11px] text-[#667085] pt-1">
                          Detected:{' '}
                          {selectedIncident.createdAt
                            ? new Date(String(selectedIncident.createdAt)).toLocaleString()
                            : '—'}{' '}
                          · Last seen: {timeAgo(selectedIncident.lastSeenAt || selectedIncident.createdAt)}
                        </p>
                      </div>

                      {snap && (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <div className="rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2.5">
                            <span className="text-[11px] text-[#667085]">CPU</span>
                            <p className="font-mono font-semibold text-[#182230]">
                              {snap.cpuUsagePercent !== null ? `${String(snap.cpuUsagePercent)}%` : '—'}
                            </p>
                          </div>
                          <div className="rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2.5">
                            <span className="text-[11px] text-[#667085]">Memory</span>
                            <p className="font-mono font-semibold text-[#182230]">
                              {snap.memoryUsagePercent !== null
                                ? `${String(snap.memoryUsagePercent)}%`
                                : '—'}
                            </p>
                          </div>
                          <div className="rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2.5">
                            <span className="text-[11px] text-[#667085]">Latency</span>
                            <p className="font-mono font-semibold text-[#182230]">
                              {snap.averageLatencyMs !== null
                                ? `${String(snap.averageLatencyMs)} ms`
                                : '—'}
                            </p>
                          </div>
                          <div className="rounded border border-[#E4E7EC] bg-[#F5F7FA] p-2.5">
                            <span className="text-[11px] text-[#667085]">Database</span>
                            <p className="font-mono font-semibold text-[#182230]">
                              {String(snap.databaseStatus || '—')}
                            </p>
                          </div>
                        </div>
                      )}

                      {status !== 'resolved' ? (
                        <div className="rounded-md border border-[#344B67]/25 bg-[#344B67]/5 p-3.5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[#182230]">Recommended Recovery</p>
                              <code className="font-mono text-[11px] text-[#344B67]">
                                {String(
                                  selectedIncident.recommendedActionId || 'restart-simulated-service'
                                )}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('recovery')}
                              className="rounded-md bg-[#344B67] px-3 py-1.5 font-semibold text-white hover:bg-[#2a3d54]"
                            >
                              Open Recovery Workflow
                            </button>
                          </div>
                          <div className="border-t border-[#E4E7EC] pt-2.5 space-y-2">
                            <input
                              value={manualReason}
                              onChange={(e) => setManualReason(e.target.value)}
                              placeholder="Manual resolution reason (required for audited resolve)"
                              className="w-full rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-xs text-[#182230]"
                            />
                            <button
                              type="button"
                              disabled={!manualReason.trim()}
                              onClick={() =>
                                updateIncidentStatus(selectedIncident, 'resolved', manualReason)
                              }
                              className="rounded-md border border-[#27845A]/30 bg-white px-3 py-1.5 font-semibold text-[#27845A] hover:bg-[#27845A]/10 disabled:opacity-50"
                            >
                              Resolve Manually (Audited)
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 p-3 text-[#27845A]">
                          Resolved{' '}
                          {selectedIncident.resolvedAt
                            ? `at ${new Date(String(selectedIncident.resolvedAt)).toLocaleString()}`
                            : ''}
                          {Boolean(selectedIncident.resolutionReason) &&
                            ` — ${String(selectedIncident.resolutionReason)}`}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 2: Analysis & Evidence */}
                  {activeTab === 'analysis' && (
                    <div className="space-y-3 text-xs">
                      <div className="rounded-md border border-[#E4E7EC] bg-white p-3.5 space-y-2">
                        <p className="font-semibold text-[#182230]">Deterministic Detection Evidence</p>
                        {evidenceList.length > 0 ? (
                          <ul className="list-disc pl-4 space-y-1 text-[#667085]">
                            {evidenceList.map((ev, idx) => (
                              <li key={idx}>{ev}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[#667085]">No raw evidence lines attached.</p>
                        )}
                      </div>

                      <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#182230]">
                            <Sparkles className="h-3.5 w-3.5 text-[#344B67]" />
                            {selectedIncident.prioritizedBy === 'adaptation_ai'
                              ? 'AI-Assisted Prioritization'
                              : 'Deterministic Fallback Prioritization'}
                          </span>
                          {factors && (
                            <div className="flex gap-1.5 font-mono text-[11px]">
                              <span className="rounded border border-[#E4E7EC] bg-white px-1.5 py-0.5">
                                Sev {String(factors.severity ?? '—')}/5
                              </span>
                              <span className="rounded border border-[#E4E7EC] bg-white px-1.5 py-0.5">
                                Imp {String(factors.businessImpact ?? '—')}/5
                              </span>
                              <span className="rounded border border-[#E4E7EC] bg-white px-1.5 py-0.5">
                                Urg {String(factors.urgency ?? '—')}/5
                              </span>
                            </div>
                          )}
                        </div>
                        <p className="text-[#667085]">
                          {String(
                            selectedIncident.priorityReason || 'No prioritization rationale logged.'
                          )}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={!workerConfigured || priorityBusyId === incId}
                            onClick={() => handleReprioritize(selectedIncident)}
                            className="inline-flex items-center gap-1 rounded border border-[#344B67]/30 bg-white px-2.5 py-1 font-medium text-[#344B67] hover:bg-[#344B67] hover:text-white disabled:opacity-50"
                          >
                            <Sparkles className="h-3 w-3" />
                            {priorityBusyId === incId ? 'Prioritizing...' : 'Re-prioritize with AI'}
                          </button>
                          <button
                            type="button"
                            disabled={aiBusyId === incId}
                            onClick={() => handleAnalyzeWithAI(selectedIncident)}
                            className="inline-flex items-center gap-1 rounded border border-[#54799F]/40 bg-white px-2.5 py-1 font-medium text-[#344B67] hover:bg-[#54799F]/15 disabled:opacity-50"
                          >
                            <Bot className="h-3 w-3" />
                            {aiBusyId === incId ? 'Analyzing...' : 'Run Root-Cause Hypothesis'}
                          </button>
                        </div>
                      </div>

                      {aiAnalyses[incId] && (
                        <div className="rounded-md border border-[#54799F]/30 bg-[#F5F7FA] p-3.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#344B67]">
                            <div className="flex items-center gap-2">
                              <AiAttributionTag kind="ai_analyzed" />
                              <span>Advisory Hypothesis</span>
                            </div>
                            <span className="font-mono">
                              Confidence: {Math.round(aiAnalyses[incId].confidence_level * 100)}%
                            </span>
                          </div>
                          <p className="text-[#182230]">{aiAnalyses[incId].incident_summary}</p>
                          <p className="text-[#667085]">
                            <strong>Probable Root Cause:</strong> {aiAnalyses[incId].probable_root_cause}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[#667085]">
                            <AiAttributionTag kind="ai_recommendation" />
                            <span>{aiAnalyses[incId].recommended_remediation}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 3: Integrated 7-Stage Recovery Workflow */}
                  {activeTab === 'recovery' && (
                    <IntegratedRecoveryWorkflow incident={selectedIncident} apps={apps} />
                  )}

                  {/* Tab 4: Activity & Verification Timeline */}
                  {activeTab === 'activity' && (
                    <div className="space-y-3 text-xs">
                      <div className="space-y-1.5">
                        <p className="font-semibold text-[#182230]">Recovery Executions ({incExecutions.length})</p>
                        {incExecutions.length === 0 ? (
                          <p className="text-[#667085]">No recovery executions recorded for this incident.</p>
                        ) : (
                          incExecutions.map((ex) => (
                            <div
                              key={String(ex.id)}
                              className="flex items-center justify-between rounded border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-1.5 font-mono"
                            >
                              <span>
                                {String(ex.actionId)} → {String(ex.targetId)}
                              </span>
                              <StatusIndicator
                                tone={String(ex.status) === 'failed' ? 'critical' : 'healthy'}
                                label={String(ex.status || 'completed')}
                              />
                            </div>
                          ))
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <p className="font-semibold text-[#182230]">Verification Results ({incVerifications.length})</p>
                        {incVerifications.length === 0 ? (
                          <p className="text-[#667085]">No independent verifications recorded yet.</p>
                        ) : (
                          incVerifications.map((v) => (
                            <div
                              key={String(v.id)}
                              className="flex items-center justify-between rounded border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-1.5 font-mono"
                            >
                              <span>Outcome: {String(v.outcome)}</span>
                              <span className="text-[#667085]">
                                {v.checkedAt ? new Date(String(v.checkedAt)).toLocaleTimeString() : '—'}
                              </span>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <p className="font-semibold text-[#182230]">Incident Audit Events ({incTimeline.length})</p>
                        {incTimeline.length === 0 ? (
                          <p className="text-[#667085]">No audit events matched to this incident.</p>
                        ) : (
                          incTimeline.map((ev) => (
                            <div
                              key={String(ev.id)}
                              className="flex items-center justify-between rounded border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-1.5 font-mono"
                            >
                              <span className="inline-flex items-center gap-1.5 text-[#182230]">
                                <Clock className="h-3 w-3 text-[#667085]" />
                                {String(ev.action)}
                              </span>
                              <span className="text-[#667085]">
                                {ev.createdAt ? new Date(String(ev.createdAt)).toLocaleTimeString() : '—'}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </section>
        )}
      </div>
    </div>
  );
}
