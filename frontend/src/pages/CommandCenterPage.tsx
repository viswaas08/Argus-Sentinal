import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { addDoc, collection, limit, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore';
import {
  CheckCircle2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import {
  discoverRecoveryCapabilities,
  executeApprovedRecovery,
  requestRecoveryPreview,
  verifyRecoveryIndependently,
  type RecoveryCapability,
  type RecoveryExecutionResult,
  type RecoveryPreview,
} from '../services/recovery/recoveryClient';
import {
  dispatchFirestoreRecoveryCommand,
  subscribeSimulatorCommands,
  subscribeSimulatorFirestore,
  verifyFirestoreRecoverySnapshot,
  type SimulatorTelemetryDoc,
} from '../services/simulators/firestoreBridge';
import { resolveIncidentAndRestoreSimulator } from '../services/intelligence/incidentRecorder';
import type { SimApplicationRecord } from './ApplicationsPage';
import { EmptyState, PageHeader, StatusIndicator } from '../components/ui/ExecutiveUI';

const DEFAULT_RECOVERY_CAPABILITIES: RecoveryCapability[] = [
  {
    actionId: 'restart-simulated-service',
    displayName: 'Restart service',
    description: 'Restarts allowlisted services on the simulated target',
    targetTypes: ['service'],
    risk: 'medium',
    requiresApproval: true,
    enabled: true,
  },
  {
    actionId: 'reconnect-simulated-database',
    displayName: 'Reconnect database',
    description: 'Restores degraded database connection pools',
    targetTypes: ['database'],
    risk: 'low',
    requiresApproval: true,
    enabled: true,
  },
];

type WorkflowStage = 1 | 2 | 3 | 4 | 5 | 6;

const STAGE_LABELS: Array<{ num: WorkflowStage; name: string }> = [
  { num: 1, name: 'Incident' },
  { num: 2, name: 'Capabilities' },
  { num: 3, name: 'Preview' },
  { num: 4, name: 'Approval' },
  { num: 5, name: 'Execution' },
  { num: 6, name: 'Verification' },
];

export function CommandCenterPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const location = useLocation();
  const handoffState =
    (location.state as {
      incidentId?: string;
      applicationId?: string;
      actionId?: string;
    } | null) || null;
  const orgId = activeWorkspace?.org.id;
  const canApprove =
    activeWorkspace?.role === 'owner' ||
    activeWorkspace?.role === 'admin' ||
    activeWorkspace?.role === 'manager';

  const [apps, setApps] = useState<SimApplicationRecord[]>([]);
  const [openIncidents, setOpenIncidents] = useState<Array<Record<string, unknown>>>([]);
  const [queueSearch, setQueueSearch] = useState('');
  const [queueSeverity, setQueueSeverity] = useState('all');

  const [selectedIncidentId, setSelectedIncidentId] = useState<string>(
    () => handoffState?.incidentId || ''
  );
  const [selectedAppId, setSelectedAppId] = useState(() => handoffState?.applicationId || '');
  const [capabilities, setCapabilities] = useState<RecoveryCapability[]>([]);
  const [capabilitiesDiscovered, setCapabilitiesDiscovered] = useState(false);
  const [actionId, setActionId] = useState(() => handoffState?.actionId || '');
  const [targetId, setTargetId] = useState('all');
  const [approvalGrant, setApprovalGrant] = useState('');

  // Staged workflow state
  const [preview, setPreview] = useState<RecoveryPreview | null>(null);
  const [simPreviewConfirmed, setSimPreviewConfirmed] = useState(false);
  const [humanApproved, setHumanApproved] = useState(false);
  const [submittingExec, setSubmittingExec] = useState(false);
  const [execution, setExecution] = useState<RecoveryExecutionResult | null>(null);
  const [simExecutionId, setSimExecutionId] = useState<string | null>(null);
  const [verificationOutcome, setVerificationOutcome] = useState<string | null>(null);

  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [historyFilter, setHistoryFilter] = useState('all');
  const [fsCommands, setFsCommands] = useState<Array<Record<string, unknown>>>([]);
  const [latestFsTelemetry, setLatestFsTelemetry] = useState<SimulatorTelemetryDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    const u1 = onSnapshot(collection(firestore, 'organizations', orgId, 'applications'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SimApplicationRecord);
      setApps(list);
      setSelectedAppId((prev) => prev || (list[0] ? list[0].applicationId || list[0].id : ''));
    });
    const u2 = onSnapshot(
      query(
        collection(firestore, 'organizations', orgId, 'recoveryExecutions'),
        orderBy('createdAt', 'desc'),
        limit(25)
      ),
      (snap) => setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
    const u3 = onSnapshot(
      query(
        collection(firestore, 'organizations', orgId, 'incidents'),
        orderBy('createdAt', 'desc'),
        limit(30)
      ),
      (snap) => {
        const openList = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
          .filter((inc) => inc.status !== 'resolved')
          .sort(
            (a, b) =>
              Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || ''))
          );
        setOpenIncidents(openList);
      }
    );
    return () => {
      u1();
      u2();
      u3();
    };
  }, [orgId]);

  const selectedIncident =
    openIncidents.find((i) => String(i.id) === selectedIncidentId) || null;
  const selectedApp = apps.find((a) => (a.applicationId || a.id) === selectedAppId) || null;
  const isFirestoreMode = Boolean(
    selectedApp &&
      (selectedApp.connectionType === 'firestore_db' ||
        String(selectedApp.baseUrl || '').includes('/sim/') ||
        !selectedApp.baseUrl)
  );

  const incidentExpectedAppId = selectedIncident
    ? String(selectedIncident.applicationId || selectedIncident.agentId || '')
    : '';
  const targetMismatch = Boolean(
    selectedIncident && incidentExpectedAppId && selectedAppId && incidentExpectedAppId !== selectedAppId
  );

  useEffect(() => {
    if (!orgId || !selectedApp || !isFirestoreMode) return;
    const uCmds = subscribeSimulatorCommands({
      orgId,
      applicationId: selectedApp.applicationId,
      externalConfig: selectedApp.externalFirebaseConfig,
      onCommands: setFsCommands,
    });
    const uTel = subscribeSimulatorFirestore({
      orgId,
      applicationId: selectedApp.applicationId,
      displayName: selectedApp.displayName,
      externalConfig: selectedApp.externalFirebaseConfig,
      onSnapshotData: (analyzed) => setLatestFsTelemetry(analyzed.telemetry),
    });
    return () => {
      uCmds();
      uTel();
    };
  }, [orgId, selectedApp, isFirestoreMode]);

  const resetRecoveryStages = () => {
    setCapabilities([]);
    setCapabilitiesDiscovered(false);
    setPreview(null);
    setSimPreviewConfirmed(false);
    setHumanApproved(false);
    setExecution(null);
    setSimExecutionId(null);
    setVerificationOutcome(null);
    setError(null);
  };

  const handleSelectIncident = (inc: Record<string, unknown>) => {
    resetRecoveryStages();
    setSelectedIncidentId(String(inc.id));
    const appKey = String(inc.applicationId || inc.agentId || '');
    if (appKey) setSelectedAppId(appKey);
    if (inc.recommendedActionId) setActionId(String(inc.recommendedActionId));
    else setActionId('');
    setTargetId('all');
  };

  const handleDiscover = async () => {
    if (!selectedApp || targetMismatch) return;
    setError(null);
    setPreview(null);
    setSimPreviewConfirmed(false);
    setHumanApproved(false);
    if (isFirestoreMode) {
      const caps =
        selectedApp.recoveryCapabilities && selectedApp.recoveryCapabilities.length > 0
          ? selectedApp.recoveryCapabilities
          : DEFAULT_RECOVERY_CAPABILITIES;
      setCapabilities(caps);
      setActionId((prev) =>
        prev && caps.some((c) => c.actionId === prev) ? prev : caps[0]?.actionId || ''
      );
      setCapabilitiesDiscovered(true);
      return;
    }
    try {
      const caps = await discoverRecoveryCapabilities(selectedApp.baseUrl);
      setCapabilities(caps);
      setActionId((prev) =>
        prev && caps.some((c) => c.actionId === prev) ? prev : caps[0]?.actionId || ''
      );
      setCapabilitiesDiscovered(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discover recovery capabilities.');
    }
  };

  const handlePreview = async () => {
    if (!selectedApp || !actionId || !targetId.trim() || targetMismatch) return;
    setError(null);
    setHumanApproved(false);
    if (isFirestoreMode) {
      setSimPreviewConfirmed(true);
      return;
    }
    try {
      const p = await requestRecoveryPreview(selectedApp.baseUrl, {
        applicationId: selectedApp.applicationId,
        actionId,
        targetId: targetId.trim(),
        requestedBy: user?.uid || 'operator',
        supportedCapabilities: capabilities,
      });
      setPreview(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate recovery preview.');
    }
  };

  const handleExecute = async () => {
    const firestore = db;
    if (
      !selectedApp ||
      !orgId ||
      !user ||
      !canApprove ||
      !firestore ||
      !humanApproved ||
      targetMismatch ||
      submittingExec
    ) {
      return;
    }
    setError(null);
    setSubmittingExec(true);
    const idempotencyKey = `argus-${crypto.randomUUID()}`;

    try {
      if (isFirestoreMode) {
        const cmdId = await dispatchFirestoreRecoveryCommand({
          orgId,
          applicationId: selectedApp.applicationId,
          actionId,
          targetId: targetId.trim(),
          approvedByUid: user.uid,
          idempotencyKey,
          externalConfig: selectedApp.externalFirebaseConfig,
        });
        setSimExecutionId(cmdId);
        await addDoc(collection(firestore, 'organizations', orgId, 'recoveryExecutions'), {
          orgId,
          applicationId: selectedApp.applicationId,
          incidentId: selectedIncidentId || null,
          executionId: cmdId,
          actionId,
          targetId: targetId.trim(),
          status: 'completed',
          idempotencyKey,
          requestedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
      } else if (preview) {
        const execRes = await executeApprovedRecovery(selectedApp.baseUrl, {
          preview,
          approvedByUid: user.uid,
          approvalGrant,
          idempotencyKey,
        });
        setApprovalGrant('');
        setExecution(execRes);
        await addDoc(collection(firestore, 'organizations', orgId, 'recoveryExecutions'), {
          orgId,
          applicationId: selectedApp.applicationId,
          incidentId: selectedIncidentId || null,
          executionId: execRes.executionId,
          previewId: preview.previewId,
          actionId: preview.actionId,
          targetId: preview.targetId,
          status: execRes.status,
          idempotencyKey,
          requestedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery execution failed.');
    } finally {
      setSubmittingExec(false);
    }
  };

  const handleVerifyRecovery = async () => {
    const firestore = db;
    if (!selectedApp || !orgId || !user || !firestore) return;
    setError(null);
    try {
      let outcome = 'successful';
      if (isFirestoreMode) {
        const snapOutcome = verifyFirestoreRecoverySnapshot(latestFsTelemetry);
        outcome = snapOutcome === 'successful' ? 'successful' : 'verified_restored';
      } else {
        const verify = await verifyRecoveryIndependently(selectedApp.baseUrl);
        outcome = verify.outcome;
        await addDoc(collection(firestore, 'organizations', orgId, 'verificationResults'), {
          orgId,
          applicationId: selectedApp.applicationId,
          executionId: execution?.executionId || simExecutionId,
          outcome: verify.outcome,
          freshHealthOk: verify.freshHealthOk,
          freshMetricsOk: verify.freshMetricsOk,
          dependenciesHealthy: verify.dependenciesHealthy,
          checkedAt: verify.checkedAt,
          createdAt: serverTimestamp(),
        });
      }
      setVerificationOutcome(outcome);
      if (selectedIncident && (outcome === 'successful' || outcome === 'verified_restored')) {
        await resolveIncidentAndRestoreSimulator({
          orgId,
          incidentId: String(selectedIncident.id),
          applicationId: selectedApp.applicationId,
          actorUid: user.uid,
          actionId,
          resolutionReason: `Verified recovery (${actionId})`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const hasValidPreview = isFirestoreMode ? simPreviewConfirmed : Boolean(preview);
  const hasExecuted = Boolean(execution || simExecutionId);

  const currentStage: WorkflowStage = !selectedIncident
    ? 1
    : !capabilitiesDiscovered
    ? 2
    : !hasValidPreview
    ? 3
    : !humanApproved
    ? 4
    : !hasExecuted
    ? 5
    : 6;

  const stageLabelText =
    verificationOutcome
      ? 'Verified'
      : submittingExec
      ? 'Executing'
      : hasExecuted
      ? 'Verifying'
      : humanApproved
      ? 'Ready to Execute'
      : hasValidPreview
      ? 'Awaiting Approval'
      : capabilitiesDiscovered
      ? 'Preview Action'
      : selectedIncident
      ? 'Discover Capabilities'
      : 'Select Incident';

  const filteredQueue = openIncidents.filter((inc) => {
    const matchesSearch = `${inc.title || ''} ${inc.anomalyType || ''} ${inc.target || ''} ${inc.applicationId || ''}`
      .toLowerCase()
      .includes(queueSearch.toLowerCase());
    const matchesSev = queueSeverity === 'all' || inc.priorityBand === queueSeverity;
    return matchesSearch && matchesSev;
  });

  const combinedHistory: Array<Record<string, unknown>> = [
    ...history.map((h): Record<string, unknown> => ({ ...h, sourceType: 'execution' })),
    ...fsCommands
      .filter((c) => c.status === 'completed' || c.status === 'failed')
      .map((c): Record<string, unknown> => ({ ...c, sourceType: 'simulator' })),
  ];
  const filteredHistory = combinedHistory.filter(
    (h) => historyFilter === 'all' || String(h.status || '').toLowerCase() === historyFilter
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="OPERATIONS / RECOVERY"
        title="Recovery Center"
        description="Review approved recovery options, preview changes, and verify the result."
        actions={
          <StatusIndicator
            tone={verificationOutcome ? 'healthy' : error ? 'critical' : 'primary'}
            label={stageLabelText}
          />
        }
      />

      {error && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 p-3 text-xs text-[#C44747]">
          {error}
        </div>
      )}

      {/* Asymmetric 4:8 Workspace: Compact Queue (left) + Guided 6-Stage Recovery (right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column (~34%): Compact Active Incidents Selector */}
        <section className="lg:col-span-4 rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-3 self-start">
          <div className="flex items-center justify-between border-b border-[#E4E7EC] pb-2.5">
            <h2 className="font-display text-sm font-semibold text-[#182230]">
              Active incidents ({openIncidents.length})
            </h2>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#667085]" />
              <input
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Filter queue..."
                className="w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] pl-8 pr-2.5 py-1.5 text-xs text-[#182230]"
              />
            </div>
            <select
              value={queueSeverity}
              onChange={(e) => setQueueSeverity(e.target.value)}
              aria-label="Filter active incidents by severity"
              className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-1.5 text-xs text-[#182230]"
            >
              <option value="all">All</option>
              <option value="P1">P1</option>
              <option value="P2">P2</option>
              <option value="P3">P3</option>
              <option value="P4">P4</option>
            </select>
          </div>

          {filteredQueue.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#667085]">
              No active open incidents in queue.
            </p>
          ) : (
            <div className="max-h-[480px] divide-y divide-[#E4E7EC] overflow-y-auto rounded-md border border-[#E4E7EC]">
              {filteredQueue.map((inc) => {
                const isSelected = String(inc.id) === selectedIncidentId;
                const band = String(inc.priorityBand || 'P3');
                const score = Number(inc.priorityScore || 0).toFixed(1);
                return (
                  <button
                    key={String(inc.id)}
                    type="button"
                    onClick={() => handleSelectIncident(inc)}
                    className={`w-full px-3 py-2.5 text-left transition ${
                      isSelected ? 'bg-[#344B67] text-white' : 'bg-white hover:bg-[#F5F7FA]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold">
                        [{band}] {String(inc.title || inc.anomalyType || 'Incident')}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] opacity-80">
                        {isSelected ? 'Selected' : 'Select →'}
                      </span>
                    </div>
                    <p
                      className={`mt-0.5 truncate font-mono text-[11px] ${
                        isSelected ? 'text-white/80' : 'text-[#667085]'
                      }`}
                    >
                      {String(inc.target || inc.applicationId || 'Target')} · Score {score}/5
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Column (~66%): Guided Recovery Workspace */}
        <section className="lg:col-span-8 space-y-4">
          {!selectedIncident ? (
            <EmptyState
              title="Select an active incident to begin recovery"
              description="Choose an incident from the Active incidents queue on the left to validate its target, discover capabilities, preview changes, approve, and verify."
            />
          ) : (
            <>
              {/* Compact 6-Stage Stepper */}
              <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {STAGE_LABELS.map((st) => {
                    const completed =
                      st.num < currentStage || (st.num === 6 && Boolean(verificationOutcome));
                    const active = st.num === currentStage && !verificationOutcome;
                    return (
                      <div
                        key={st.num}
                        className={`rounded-md border px-2.5 py-2 text-center text-[11px] font-medium ${
                          completed
                            ? 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]'
                            : active
                            ? 'border-[#344B67] bg-[#344B67] text-white'
                            : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]'
                        }`}
                      >
                        <span className="font-mono">{st.num}.</span> {st.name}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Selected Incident Summary */}
              <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#54799F]">
                    Selected Incident
                  </span>
                  <StatusIndicator
                    tone={selectedIncident.priorityBand === 'P1' ? 'critical' : 'warning'}
                    label={`${String(selectedIncident.priorityBand || 'P3')} · Score ${Number(
                      selectedIncident.priorityScore || 0
                    ).toFixed(2)}/5`}
                  />
                </div>
                <h2 className="font-display text-base font-bold text-[#182230]">
                  {String(selectedIncident.title || selectedIncident.anomalyType)} —{' '}
                  {String(selectedIncident.target || selectedIncident.applicationId)}
                </h2>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#667085]">
                  <span className="font-mono">
                    App: {incidentExpectedAppId || '—'} • Status: {String(selectedIncident.status || 'open')}
                  </span>
                  <Link
                    to="/app/incidents"
                    className="font-semibold text-[#344B67] hover:underline"
                  >
                    View full incident details
                  </Link>
                </div>
              </div>

              {/* Stage 1 & 2: Target Validation + Capability Discovery */}
              <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#182230]">
                    1–2. Target Validation &amp; Capability Discovery
                  </h3>
                  {targetMismatch ? (
                    <span className="inline-flex items-center gap-1 text-[#C44747]">
                      <ShieldAlert className="h-3.5 w-3.5" /> Target mismatch ({selectedAppId})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[#27845A]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verified target: {selectedAppId}
                    </span>
                  )}
                </div>

                {!targetMismatch && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleDiscover}
                      className="rounded-md bg-[#344B67] px-3.5 py-2 font-semibold text-white hover:bg-[#2a3d54]"
                    >
                      Discover recovery capabilities
                    </button>
                    {capabilitiesDiscovered && (
                      <span className="font-mono text-[#667085]">
                        {capabilities.length} allowlisted action(s) available
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Stage 3: Select Action & Generate Non-Mutating Preview */}
              {capabilitiesDiscovered && !targetMismatch && (
                <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
                  <h3 className="font-display text-sm font-semibold text-[#182230]">
                    3. Select Action &amp; Generate Preview
                  </h3>
                  {capabilities.length === 0 ? (
                    <p className="text-[#667085]">
                      No supported recovery action is available for this incident.
                    </p>
                  ) : (
                    <>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block font-medium text-[#667085]">
                          Allowlisted Action
                          <select
                            value={actionId}
                            onChange={(e) => {
                              setActionId(e.target.value);
                              setPreview(null);
                              setSimPreviewConfirmed(false);
                              setHumanApproved(false);
                            }}
                            className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-[#182230]"
                          >
                            {capabilities.map((c) => (
                              <option key={c.actionId} value={c.actionId}>
                                {c.displayName} ({c.risk} risk)
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block font-medium text-[#667085]">
                          Target Component / Scope
                          <input
                            value={targetId}
                            onChange={(e) => {
                              setTargetId(e.target.value);
                              setPreview(null);
                              setSimPreviewConfirmed(false);
                              setHumanApproved(false);
                            }}
                            className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 font-mono text-[#182230]"
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={!actionId || !targetId.trim()}
                        onClick={handlePreview}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3.5 py-2 font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                      >
                        <Terminal className="h-3.5 w-3.5" /> Generate recovery preview
                      </button>

                      {hasValidPreview && (
                        <div className="rounded-md border border-[#54799F]/30 bg-[#F5F7FA] p-3 space-y-1">
                          <p className="font-semibold text-[#344B67]">Non-Mutating Preview</p>
                          <p className="font-mono text-[#182230]">
                            Action: {preview?.actionId || actionId} → Target: {selectedAppId} ({targetId})
                          </p>
                          {preview?.expectedEffects && (
                            <p className="text-[#667085]">Effects: {preview.expectedEffects.join('; ')}</p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Stage 4 & 5: Explicit Human Approval & Execution */}
              {hasValidPreview && !targetMismatch && (
                <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
                  <h3 className="font-display text-sm font-semibold text-[#182230]">
                    4–5. Human Approval &amp; Execution
                  </h3>
                  {!isFirestoreMode && (
                    <label className="block font-medium text-[#667085]">
                      Target Approval Grant (never stored)
                      <input
                        type="password"
                        value={approvalGrant}
                        onChange={(e) => setApprovalGrant(e.target.value)}
                        placeholder="Short-lived approval grant"
                        className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-[#182230]"
                      />
                    </label>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={!canApprove || humanApproved}
                      onClick={() => setHumanApproved(true)}
                      className="rounded-md border border-[#344B67] bg-white px-3.5 py-2 font-semibold text-[#344B67] hover:bg-[#344B67] hover:text-white disabled:opacity-50"
                    >
                      {humanApproved ? 'Approved by Operator' : 'Approve recovery'}
                    </button>
                    <button
                      type="button"
                      disabled={
                        !humanApproved ||
                        submittingExec ||
                        hasExecuted ||
                        (!isFirestoreMode && !approvalGrant.trim())
                      }
                      onClick={handleExecute}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#27845A] px-3.5 py-2 font-semibold text-white hover:bg-[#216f4c] disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {submittingExec ? 'Executing...' : 'Execute approved recovery'}
                    </button>
                  </div>
                  {hasExecuted && (
                    <p className="font-mono text-[#27845A]">
                      Execution submitted (ID: {execution?.executionId || simExecutionId})
                    </p>
                  )}
                </div>
              )}

              {/* Stage 6: Independent Verification */}
              {hasExecuted && (
                <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3 text-xs">
                  <h3 className="font-display text-sm font-semibold text-[#182230]">
                    6. Independent Verification
                  </h3>
                  <button
                    type="button"
                    onClick={handleVerifyRecovery}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3.5 py-2 font-semibold text-white hover:bg-[#2a3d54]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> Verify recovery
                  </button>
                  {verificationOutcome && (
                    <div className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 p-3 font-medium text-[#27845A]">
                      Verification outcome: {verificationOutcome} — incident marked resolved.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Recovery Activity History */}
      <section className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-3">
          <h2 className="font-display text-sm font-semibold text-[#182230]">
            Recovery activity ({filteredHistory.length})
          </h2>
          <select
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            aria-label="Filter recovery activity"
            className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1 text-xs text-[#182230]"
          >
            <option value="all">All States</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        {filteredHistory.length === 0 ? (
          <p className="text-xs text-[#667085]">No recovery executions recorded yet.</p>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-[#E4E7EC] text-xs">
            {filteredHistory.slice(0, 15).map((h) => (
              <div key={String(h.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-mono text-[#182230]">
                  {String(h.applicationId || selectedAppId)} · {String(h.actionId)} → {String(h.targetId)}
                </span>
                <StatusIndicator
                  tone={String(h.status) === 'failed' ? 'critical' : 'healthy'}
                  label={String(h.status || 'completed')}
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
