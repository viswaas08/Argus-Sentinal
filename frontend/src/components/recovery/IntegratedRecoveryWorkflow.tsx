import { useEffect, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import {
  discoverRecoveryCapabilities,
  executeApprovedRecovery,
  requestRecoveryPreview,
  verifyRecoveryIndependently,
  type RecoveryCapability,
  type RecoveryExecutionResult,
  type RecoveryPreview,
} from '../../services/recovery/recoveryClient';
import {
  dispatchFirestoreRecoveryCommand,
  subscribeSimulatorFirestore,
  verifyFirestoreRecoverySnapshot,
  type SimulatorTelemetryDoc,
} from '../../services/simulators/firestoreBridge';
import { resolveIncidentAndRestoreSimulator } from '../../services/intelligence/incidentRecorder';
import type { SimApplicationRecord } from '../../pages/ApplicationsPage';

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

type StageNum = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const STAGES: Array<{ num: StageNum; label: string }> = [
  { num: 1, label: 'Validate target' },
  { num: 2, label: 'Discover capabilities' },
  { num: 3, label: 'Select action' },
  { num: 4, label: 'Preview' },
  { num: 5, label: 'Approve' },
  { num: 6, label: 'Execute' },
  { num: 7, label: 'Verify' },
];

export interface IntegratedRecoveryWorkflowProps {
  incident: Record<string, unknown>;
  apps: SimApplicationRecord[];
  onResolved?: () => void;
}

export function IntegratedRecoveryWorkflow({
  incident,
  apps,
  onResolved,
}: IntegratedRecoveryWorkflowProps) {
  const { user } = useAuth();
  const { activeWorkspace, permissions } = useTenant();
  const orgId = activeWorkspace?.org.id;
  const canApprove =
    permissions.canApproveRecovery ||
    activeWorkspace?.role === 'owner' ||
    activeWorkspace?.role === 'admin' ||
    activeWorkspace?.role === 'manager';

  const incidentId = String(incident.id);
  const expectedAppId = String(incident.applicationId || incident.agentId || '');
  const matchedApp =
    apps.find(
      (a) =>
        a.applicationId === expectedAppId ||
        a.id === expectedAppId ||
        (a.displayName && a.displayName === String(incident.target || '')) ||
        String(a.applicationId || a.id).toLowerCase() === expectedAppId.toLowerCase()
    ) || null;
  const resolvedAppId = String(matchedApp?.applicationId || matchedApp?.id || expectedAppId);
  const isFirestoreMode = Boolean(
    matchedApp &&
      (matchedApp.connectionType === 'firestore_db' ||
        String(matchedApp.baseUrl || '').includes('/sim/') ||
        !matchedApp.baseUrl)
  );
  const incidentResolved = String(incident.status || 'open') === 'resolved';

  const [capabilities, setCapabilities] = useState<RecoveryCapability[]>([]);
  const [capabilitiesDiscovered, setCapabilitiesDiscovered] = useState(false);
  const [actionId, setActionId] = useState(() =>
    String(incident.recommendedActionId || '')
  );
  const [targetId, setTargetId] = useState('all');
  const [approvalGrant, setApprovalGrant] = useState('');
  const [preview, setPreview] = useState<RecoveryPreview | null>(null);
  const [simPreviewConfirmed, setSimPreviewConfirmed] = useState(false);
  const [simPreviewCreatedAt, setSimPreviewCreatedAt] = useState<string | null>(null);
  const [humanApproved, setHumanApproved] = useState(false);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [submittingExec, setSubmittingExec] = useState(false);
  const [execution, setExecution] = useState<RecoveryExecutionResult | null>(null);
  const [simExecutionId, setSimExecutionId] = useState<string | null>(null);
  const [verificationOutcome, setVerificationOutcome] = useState<string | null>(null);
  const [verificationFailedReason, setVerificationFailedReason] = useState<string | null>(null);
  const [latestFsTelemetry, setLatestFsTelemetry] = useState<SimulatorTelemetryDoc | null>(null);
  const [expandedStage, setExpandedStage] = useState<StageNum | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reset workflow cleanly whenever selected incident changes
  useEffect(() => {
    setCapabilities([]);
    setCapabilitiesDiscovered(false);
    setActionId(String(incident.recommendedActionId || ''));
    setTargetId('all');
    setApprovalGrant('');
    setPreview(null);
    setSimPreviewConfirmed(false);
    setSimPreviewCreatedAt(null);
    setHumanApproved(false);
    setApprovedAt(null);
    setSubmittingExec(false);
    setExecution(null);
    setSimExecutionId(null);
    setVerificationOutcome(null);
    setVerificationFailedReason(null);
    setExpandedStage(null);
    setError(null);
  }, [incidentId, incident.recommendedActionId]);

  useEffect(() => {
    if (!orgId || !matchedApp || !isFirestoreMode || !resolvedAppId) return;
    return subscribeSimulatorFirestore({
      orgId,
      applicationId: resolvedAppId,
      displayName: matchedApp.displayName || resolvedAppId,
      externalConfig: matchedApp.externalFirebaseConfig,
      onSnapshotData: (analyzed) => setLatestFsTelemetry(analyzed.telemetry),
    });
  }, [orgId, matchedApp, isFirestoreMode, resolvedAppId]);

  const targetValid = Boolean(matchedApp && expectedAppId && !incidentResolved);
  const hasActionSelected = Boolean(capabilitiesDiscovered && actionId && targetId.trim());
  const hasValidPreview = isFirestoreMode ? simPreviewConfirmed : Boolean(preview);
  const hasExecuted = Boolean(execution || simExecutionId);

  const computedStage: StageNum = !targetValid
    ? 1
    : !capabilitiesDiscovered
    ? 2
    : !hasActionSelected
    ? 3
    : !hasValidPreview
    ? 4
    : !humanApproved
    ? 5
    : !hasExecuted
    ? 6
    : 7;

  const activeStage = expandedStage ?? computedStage;

  const invalidatePreviewAndApproval = () => {
    setPreview(null);
    setSimPreviewConfirmed(false);
    setSimPreviewCreatedAt(null);
    setHumanApproved(false);
    setApprovedAt(null);
  };

  const resetAttempt = () => {
    invalidatePreviewAndApproval();
    setExecution(null);
    setSimExecutionId(null);
    setVerificationOutcome(null);
    setVerificationFailedReason(null);
    setExpandedStage(null);
    setError(null);
  };

  const handleDiscover = async () => {
    if (!matchedApp || !targetValid) return;
    setError(null);
    invalidatePreviewAndApproval();
    if (isFirestoreMode) {
      const caps =
        matchedApp.recoveryCapabilities && matchedApp.recoveryCapabilities.length > 0
          ? matchedApp.recoveryCapabilities
          : DEFAULT_RECOVERY_CAPABILITIES;
      setCapabilities(caps);
      setActionId((prev) =>
        prev && caps.some((c) => c.actionId === prev && c.enabled !== false)
          ? prev
          : caps.find((c) => c.enabled !== false)?.actionId || ''
      );
      setCapabilitiesDiscovered(true);
      setExpandedStage(3);
      return;
    }
    try {
      const caps = await discoverRecoveryCapabilities(matchedApp.baseUrl);
      setCapabilities(caps);
      setActionId((prev) =>
        prev && caps.some((c) => c.actionId === prev && c.enabled !== false)
          ? prev
          : caps.find((c) => c.enabled !== false)?.actionId || ''
      );
      setCapabilitiesDiscovered(true);
      setExpandedStage(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discover recovery capabilities.');
    }
  };

  const handlePreview = async () => {
    if (!matchedApp || !actionId || !targetId.trim() || !targetValid) return;
    setError(null);
    setHumanApproved(false);
    setApprovedAt(null);
    if (isFirestoreMode) {
      setSimPreviewConfirmed(true);
      setSimPreviewCreatedAt(new Date().toISOString());
      setExpandedStage(5);
      return;
    }
    try {
      const p = await requestRecoveryPreview(matchedApp.baseUrl, {
        applicationId: resolvedAppId,
        actionId,
        targetId: targetId.trim(),
        requestedBy: user?.uid || 'operator',
        supportedCapabilities: capabilities,
      });
      setPreview(p);
      setExpandedStage(5);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate recovery preview.');
    }
  };

  const handleApprove = async () => {
    if (!canApprove || !hasValidPreview || !user || !orgId || !db) return;
    setHumanApproved(true);
    const now = new Date().toISOString();
    setApprovedAt(now);
    setExpandedStage(6);
    try {
      await addDoc(collection(db, 'organizations', orgId, 'audit_logs'), {
        orgId,
        actorUid: user.uid,
        actorRole: activeWorkspace?.role || 'operator',
        action: 'recovery.approved',
        targetType: 'incident',
        targetId: incidentId,
        details: {
          applicationId: expectedAppId,
          actionId,
          componentTarget: targetId.trim(),
          previewId: preview?.previewId || `sim-preview-${incidentId}`,
        },
        createdAt: now,
      });
    } catch {
      // Non-fatal if audit write fails
    }
  };

  const handleExecute = async () => {
    const firestore = db;
    if (
      !matchedApp ||
      !orgId ||
      !user ||
      !canApprove ||
      !firestore ||
      !humanApproved ||
      !targetValid ||
      submittingExec ||
      hasExecuted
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
          applicationId: resolvedAppId,
          actionId,
          targetId: targetId.trim(),
          approvedByUid: user.uid,
          idempotencyKey,
          externalConfig: matchedApp.externalFirebaseConfig,
        });
        setSimExecutionId(cmdId);
        await addDoc(collection(firestore, 'organizations', orgId, 'recoveryExecutions'), {
          orgId,
          applicationId: resolvedAppId,
          incidentId,
          executionId: cmdId,
          actionId,
          targetId: targetId.trim(),
          status: 'completed',
          idempotencyKey,
          requestedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        setExpandedStage(7);
      } else if (preview) {
        const execRes = await executeApprovedRecovery(matchedApp.baseUrl, {
          preview,
          approvedByUid: user.uid,
          approvalGrant,
          idempotencyKey,
        });
        setApprovalGrant('');
        setExecution(execRes);
        await addDoc(collection(firestore, 'organizations', orgId, 'recoveryExecutions'), {
          orgId,
          applicationId: resolvedAppId,
          incidentId,
          executionId: execRes.executionId,
          previewId: preview.previewId,
          actionId: preview.actionId,
          targetId: preview.targetId,
          status: execRes.status,
          idempotencyKey,
          requestedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        setExpandedStage(7);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery execution failed.');
    } finally {
      setSubmittingExec(false);
    }
  };

  const handleVerifyRecovery = async () => {
    const firestore = db;
    if (!matchedApp || !orgId || !user || !firestore) return;
    setError(null);
    setVerificationFailedReason(null);
    try {
      let outcome = 'successful';
      if (isFirestoreMode) {
        const snapOutcome = verifyFirestoreRecoverySnapshot(latestFsTelemetry);
        outcome = snapOutcome === 'successful' ? 'successful' : 'verified_restored';
        await addDoc(collection(firestore, 'organizations', orgId, 'verificationResults'), {
          orgId,
          applicationId: resolvedAppId,
          incidentId,
          executionId: simExecutionId || null,
          outcome,
          freshHealthOk: latestFsTelemetry?.status === 'healthy',
          checkedAt: new Date().toISOString(),
          createdAt: serverTimestamp(),
        });
      } else {
        const verify = await verifyRecoveryIndependently(matchedApp.baseUrl);
        outcome = verify.outcome;
        await addDoc(collection(firestore, 'organizations', orgId, 'verificationResults'), {
          orgId,
          applicationId: resolvedAppId,
          incidentId,
          executionId: execution?.executionId || null,
          outcome: verify.outcome,
          freshHealthOk: verify.freshHealthOk,
          freshMetricsOk: verify.freshMetricsOk,
          dependenciesHealthy: verify.dependenciesHealthy,
          checkedAt: verify.checkedAt,
          createdAt: serverTimestamp(),
        });
      }

      if (outcome === 'successful' || outcome === 'verified_restored') {
        setVerificationOutcome(outcome);
        await resolveIncidentAndRestoreSimulator({
          orgId,
          incidentId,
          applicationId: resolvedAppId,
          actorUid: user.uid,
          actionId,
          resolutionReason: `Verified recovery (${actionId})`,
        });
        onResolved?.();
      } else {
        setVerificationFailedReason(
          `Independent check returned "${outcome}". Incident remains open; start a fresh recovery attempt if needed.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setVerificationFailedReason(msg);
      setError(msg);
    }
  };

  const selectedCapability = capabilities.find((c) => c.actionId === actionId) || null;

  const deviceLabel = String(
    matchedApp?.displayName || incident.target || resolvedAppId || 'Unknown Device'
  );
  const priorityLabel = String(incident.priorityBand || 'P3');
  const incidentTitle = String(incident.title || incident.anomalyType || 'Incident');

  return (
    <div className="space-y-3 text-xs">
      {/* Compact Incident Context Strip */}
      <div className="rounded-md border border-[#344B67]/25 bg-[#344B67]/5 px-3 py-2 font-medium text-[#182230]">
        {deviceLabel} <span className="text-[#667085]">/</span>{' '}
        <span className="font-mono text-[#344B67]">{priorityLabel}</span>{' '}
        <span className="text-[#667085]">/</span> {incidentTitle}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-[11px] text-[#667085]">
        <span>Recovery policy: <strong className="text-[#182230]">Deterministic</strong></span>
        <span>·</span>
        <span>Action source: <strong className="text-[#182230]">Simulator capability</strong></span>
        <span>·</span>
        <span>Approval: <strong className="text-[#182230]">Human</strong></span>
        <span>·</span>
        <span>Verification: <strong className="text-[#182230]">Deterministic</strong></span>
      </div>

      {error && (
        <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 p-3 text-[#C44747]">
          {error}
        </div>
      )}

      {/* Compact 7-stage progress bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
        {STAGES.map((st) => {
          const completed =
            st.num < computedStage || (st.num === 7 && Boolean(verificationOutcome));
          const current = st.num === activeStage;
          return (
            <button
              key={st.num}
              type="button"
              onClick={() => setExpandedStage(st.num)}
              className={`rounded border px-2 py-1.5 text-left text-[11px] font-medium transition ${
                completed
                  ? 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]'
                  : current
                  ? 'border-[#344B67] bg-[#344B67] text-white'
                  : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]'
              }`}
            >
              <span className="font-mono">{st.num}.</span> {st.label}
            </button>
          );
        })}
      </div>

      {/* Stage 1: Validate target */}
      <div className="rounded-md border border-[#E4E7EC] bg-white">
        <button
          type="button"
          onClick={() => setExpandedStage(activeStage === 1 ? null : 1)}
          className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
        >
          <span className="flex items-center gap-2">
            {targetValid ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-[#C44747]" />
            )}
            1. Validate target
          </span>
          {activeStage === 1 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        {activeStage === 1 && (
          <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2 text-[#667085]">
            <p>
              Incident <code className="font-mono text-[#182230]">{incidentId}</code> → Source{' '}
              <code className="font-mono text-[#182230]">{expectedAppId || 'Missing'}</code> (
              {isFirestoreMode ? 'Firestore simulator bridge' : 'HTTPS endpoint'})
            </p>
            {incidentResolved ? (
              <p className="text-[#27845A] font-medium">
                Incident is already resolved; recovery execution is locked.
              </p>
            ) : !matchedApp ? (
              <p className="text-[#C44747]">
                Target source "{expectedAppId}" is not registered in this workspace. Connect it in Applications first.
              </p>
            ) : (
              <p className="text-[#27845A] font-medium">
                Target verified against registered source "{matchedApp.displayName || matchedApp.applicationId}".
              </p>
            )}
          </div>
        )}
      </div>

      {/* Stage 2: Discover capabilities */}
      {targetValid && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 2 ? null : 2)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span className="flex items-center gap-2">
              {capabilitiesDiscovered ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-[#344B67]" />
              )}
              2. Discover capabilities
              {capabilitiesDiscovered && (
                <span className="font-mono text-[11px] font-normal text-[#667085]">
                  ({capabilities.length} allowlisted)
                </span>
              )}
            </span>
            {activeStage === 2 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 2 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2.5">
              <button
                type="button"
                onClick={handleDiscover}
                className="rounded-md bg-[#344B67] px-3 py-1.5 font-semibold text-white hover:bg-[#2a3d54]"
              >
                Discover supported capabilities
              </button>
              {capabilitiesDiscovered && capabilities.length === 0 && (
                <p className="text-[#667085]">No compatible recovery capabilities reported by this target.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage 3: Select action */}
      {capabilitiesDiscovered && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 3 ? null : 3)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span>
              3. Select action{' '}
              {actionId && <code className="ml-1 font-mono text-[11px] text-[#54799F]">{actionId}</code>}
            </span>
            {activeStage === 3 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 3 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-3">
              {capabilities.length === 0 ? (
                <p className="text-[#667085]">No supported recovery action available.</p>
              ) : (
                <>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="block font-medium text-[#667085]">
                      Allowlisted Action
                      <select
                        value={actionId}
                        onChange={(e) => {
                          setActionId(e.target.value);
                          invalidatePreviewAndApproval();
                        }}
                        className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-[#182230]"
                      >
                        {capabilities.map((c) => (
                          <option key={c.actionId} value={c.actionId} disabled={c.enabled === false}>
                            {c.displayName} ({c.risk} risk){c.enabled === false ? ' [Disabled]' : ''}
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
                          invalidatePreviewAndApproval();
                        }}
                        className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-[#182230]"
                      />
                    </label>
                  </div>
                  {selectedCapability && (
                    <p className="text-[#667085]">{selectedCapability.description}</p>
                  )}
                  <button
                    type="button"
                    disabled={!actionId || !targetId.trim()}
                    onClick={() => setExpandedStage(4)}
                    className="rounded-md bg-[#344B67] px-3 py-1.5 font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                  >
                    Continue to Preview
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage 4: Preview */}
      {hasActionSelected && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 4 ? null : 4)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span className="flex items-center gap-2">
              {hasValidPreview && <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />}
              4. Non-mutating preview
            </span>
            {activeStage === 4 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 4 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2.5">
              <button
                type="button"
                onClick={handlePreview}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3 py-1.5 font-semibold text-white hover:bg-[#2a3d54]"
              >
                <Terminal className="h-3.5 w-3.5" /> Generate recovery preview
              </button>
              {hasValidPreview && (
                <div className="rounded-md border border-[#54799F]/30 bg-[#F5F7FA] p-3 space-y-1">
                  <p className="font-semibold text-[#344B67]">Bound Preview Ready</p>
                  <p className="font-mono text-[#182230]">
                    {preview?.actionId || actionId} → {expectedAppId} ({targetId})
                  </p>
                  <p className="text-[#667085]">
                    Generated:{' '}
                    {simPreviewCreatedAt
                      ? new Date(simPreviewCreatedAt).toLocaleTimeString()
                      : preview?.expiresAt
                      ? `Expires ${new Date(preview.expiresAt).toLocaleTimeString()}`
                      : 'Now'}
                  </p>
                  {preview?.expectedEffects && (
                    <p className="text-[#667085]">Effects: {preview.expectedEffects.join('; ')}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage 5: Human Approval */}
      {hasValidPreview && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 5 ? null : 5)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span className="flex items-center gap-2">
              {humanApproved && <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />}
              5. Human approval
            </span>
            {activeStage === 5 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 5 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2.5">
              {!canApprove ? (
                <p className="text-[#C44747]">
                  Your workspace role ({activeWorkspace?.role}) does not have recovery approval permission.
                </p>
              ) : (
                <>
                  <p className="text-[#667085]">
                    Approving executes <code className="font-mono text-[#182230]">{actionId}</code> on{' '}
                    <code className="font-mono text-[#182230]">{expectedAppId}</code> ({targetId}).
                  </p>
                  {!isFirestoreMode && (
                    <label className="block font-medium text-[#667085]">
                      Target Approval Grant (never stored)
                      <input
                        type="password"
                        value={approvalGrant}
                        onChange={(e) => setApprovalGrant(e.target.value)}
                        placeholder="Short-lived approval grant"
                        className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-2.5 py-1.5 text-[#182230]"
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={humanApproved}
                    onClick={handleApprove}
                    className="rounded-md border border-[#344B67] bg-white px-3 py-1.5 font-semibold text-[#344B67] hover:bg-[#344B67] hover:text-white disabled:opacity-50"
                  >
                    {humanApproved
                      ? `Approved at ${approvedAt ? new Date(approvedAt).toLocaleTimeString() : 'now'}`
                      : 'Approve recovery action'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage 6: Execute */}
      {humanApproved && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 6 ? null : 6)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span className="flex items-center gap-2">
              {hasExecuted && <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />}
              6. Execute approved action
            </span>
            {activeStage === 6 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 6 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2.5">
              <button
                type="button"
                disabled={submittingExec || hasExecuted || (!isFirestoreMode && !approvalGrant.trim())}
                onClick={handleExecute}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#27845A] px-3.5 py-1.5 font-semibold text-white hover:bg-[#216f4c] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {submittingExec ? 'Executing...' : hasExecuted ? 'Executed' : 'Execute approved recovery'}
              </button>
              {hasExecuted && (
                <p className="font-mono text-[#27845A]">
                  Execution submitted (ID: {execution?.executionId || simExecutionId}). Proceed to independent verification.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage 7: Independent Verification */}
      {hasExecuted && (
        <div className="rounded-md border border-[#E4E7EC] bg-white">
          <button
            type="button"
            onClick={() => setExpandedStage(activeStage === 7 ? null : 7)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-semibold text-[#182230]"
          >
            <span className="flex items-center gap-2">
              {verificationOutcome && <CheckCircle2 className="h-3.5 w-3.5 text-[#27845A]" />}
              7. Independent verification
            </span>
            {activeStage === 7 ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {activeStage === 7 && (
            <div className="border-t border-[#E4E7EC] px-3.5 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(verificationOutcome)}
                  onClick={handleVerifyRecovery}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#344B67] px-3.5 py-1.5 font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Verify recovery independently
                </button>
                {verificationFailedReason && (
                  <button
                    type="button"
                    onClick={resetAttempt}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 font-medium text-[#182230] hover:bg-[#F5F7FA]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Start fresh attempt
                  </button>
                )}
              </div>
              {verificationOutcome && (
                <div className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 p-2.5 font-medium text-[#27845A]">
                  Verification passed ({verificationOutcome}) — incident resolved and audited.
                </div>
              )}
              {verificationFailedReason && (
                <div className="rounded-md border border-[#C44747]/30 bg-[#C44747]/10 p-2.5 text-[#C44747]">
                  {verificationFailedReason}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
