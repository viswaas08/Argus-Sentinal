import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import {
  analyzeSimulatorTelemetry,
  defaultDesignatedApiKey,
  hashSimulatorApiKey,
  type SimulatorTelemetryDoc,
} from './firestoreBridge';
import { recordOrUpdateSimulatorIncident } from '../intelligence/incidentRecorder';

export interface ExecutedSimCommand {
  id: string;
  actionId: string;
  targetId: string;
  status: string;
  executedAt: string;
  message: string;
}

function randInt([min, max]: [number, number]): number {
  return Math.round(min + Math.random() * (max - min));
}

/**
 * Dynamic simulation tick: varies healthy resource metrics realistically.
 * Errors and degraded states are triggered only via manual fault injection.
 */
export function computeDynamicSimulatorState(
  prev: SimulatorTelemetryDoc,
  _transitionStatus?: boolean
): SimulatorTelemetryDoc {
  const isManualFault =
    Boolean(prev.activeScenario && prev.activeScenario !== 'none') ||
    (prev.status && prev.status !== 'healthy');

  if (isManualFault) {
    // Preserve manual fault status while varying live telemetry around fault levels
    return {
      ...prev,
      cpuUsagePercent: randInt([72, 94]),
      memoryUsagePercent: randInt([70, 92]),
      diskUsagePercent: Math.max(30, Math.min(96, Math.round((prev.diskUsagePercent ?? 58) + (Math.random() * 4 - 2)))),
      averageLatencyMs:
        prev.dependencies?.database === 'unhealthy' ? randInt([950, 1650]) : randInt([260, 620]),
    };
  }

  return {
    ...prev,
    status: 'healthy',
    activeScenario: 'none',
    cpuUsagePercent: randInt([20, 44]),
    memoryUsagePercent: randInt([35, 58]),
    diskUsagePercent: Math.max(30, Math.min(75, Math.round((prev.diskUsagePercent ?? 48) + (Math.random() * 4 - 2)))),
    averageLatencyMs: randInt([14, 38]),
    dependencies: {
      ...(prev.dependencies || {}),
      database: 'healthy',
      network: 'healthy',
    },
  };
}

export function useSimulatorSync(params: {
  applicationId: string;
  initialState: SimulatorTelemetryDoc;
  onExecuteCommand: (actionId: string, targetId: string) => { message: string };
}) {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;

  const [state, setState] = useState<SimulatorTelemetryDoc>(params.initialState);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [commandLog, setCommandLog] = useState<ExecutedSimCommand[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);

  const pushTelemetry = async (nextState: SimulatorTelemetryDoc) => {
    const firestore = db;
    if (!firestore || !orgId || !user) return;
    try {
      const keyHash = await hashSimulatorApiKey(defaultDesignatedApiKey(params.applicationId));
      await setDoc(
        doc(firestore, 'organizations', orgId, 'simulatorSync', params.applicationId),
        {
          ...nextState,
          orgId,
          applicationId: params.applicationId,
          designatedApiKeyHash: keyHash,
          simulationMode: true,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      const analyzed = analyzeSimulatorTelemetry(
        params.applicationId,
        params.applicationId,
        nextState,
        []
      );
      void recordOrUpdateSimulatorIncident({
        orgId,
        applicationId: params.applicationId,
        displayName: params.applicationId,
        analyzed,
      });
      setLastSyncedAt(new Date().toLocaleTimeString());
      setSyncError(null);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync simulator telemetry');
    }
  };

  // Push initial & updated state whenever syncEnabled is true
  useEffect(() => {
    if (!syncEnabled || !orgId || !user) return;
    void pushTelemetry(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncEnabled, orgId, user, state]);

  // Listen for recovery commands sent by Argus Sentinel
  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    const q = query(
      collection(firestore, 'organizations', orgId, 'simulatorCommands'),
      where('applicationId', '==', params.applicationId),
      where('status', '==', 'pending')
    );
    return onSnapshot(q, (snap) => {
      for (const d of snap.docs) {
        const cmd = d.data() as { actionId?: string; targetId?: string };
        const actionId = String(cmd.actionId || 'restart-simulated-service');
        const targetId = String(cmd.targetId || 'default');
        const result = params.onExecuteCommand(actionId, targetId);
        const nowIso = new Date().toISOString();

        setCommandLog((prev) => [
          {
            id: d.id,
            actionId,
            targetId,
            status: 'completed',
            executedAt: new Date().toLocaleTimeString(),
            message: result.message,
          },
          ...prev.slice(0, 14),
        ]);

        void updateDoc(d.ref, {
          status: 'completed',
          completedAt: nowIso,
          resultMessage: result.message,
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, params.applicationId]);

  return {
    orgId,
    state,
    setState,
    syncEnabled,
    setSyncEnabled,
    lastSyncedAt,
    commandLog,
    syncError,
    pushNow: () => pushTelemetry(state),
  };
}
