import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, RotateCcw, Zap } from 'lucide-react';

export interface ScenarioDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  affectedComponent: string;
  expectedMetrics: string;
  expectedIncidentType: string;
  resetBehavior: string;
}

export interface ScenarioEventRecord {
  id: string;
  timestamp: string;
  type: 'scenario.injected' | 'scenario.reset';
  scenarioId: string;
  detail: string;
}

interface ScenarioLabPanelProps {
  deviceName: string;
  activeScenario: string;
  scenarios: ScenarioDefinition[];
  onInjectScenario: (scenarioId: string) => void;
  onResetHealthy: () => void;
}

export function ScenarioLabPanel({
  deviceName,
  activeScenario,
  scenarios,
  onInjectScenario,
  onResetHealthy,
}: ScenarioLabPanelProps) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [events, setEvents] = useState<ScenarioEventRecord[]>([]);

  const previewTarget = scenarios.find((s) => s.id === previewId) || null;
  const hasActiveScenario = Boolean(activeScenario && activeScenario !== 'none');

  const handleConfirmInject = () => {
    if (!previewTarget || activeScenario === previewTarget.id) return;
    onInjectScenario(previewTarget.id);
    setEvents((prev) => [
      {
        id: `ev-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        type: 'scenario.injected',
        scenarioId: previewTarget.id,
        detail: `Injected "${previewTarget.name}" on ${previewTarget.affectedComponent}. Waiting for Argus telemetry sync.`,
      },
      ...prev.slice(0, 14),
    ]);
    setPreviewId(null);
  };

  const handleReset = () => {
    onResetHealthy();
    setPreviewId(null);
    setEvents((prev) => [
      {
        id: `ev-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        type: 'scenario.reset',
        scenarioId: activeScenario || 'none',
        detail: `Reset ${deviceName} to nominal healthy state.`,
      },
      ...prev.slice(0, 14),
    ]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-white px-4 py-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#54799F]">
            Scenario Lab · Preset Simulation Catalogue
          </p>
          <p className="text-xs text-[#667085]">
            Preview and inject deterministic mock failures for <span className="font-semibold text-[#182230]">{deviceName}</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
              hasActiveScenario
                ? 'border-[#B7791F]/40 bg-[#B7791F]/10 text-[#B7791F]'
                : 'border-[#27845A]/30 bg-[#27845A]/10 text-[#27845A]'
            }`}
          >
            {hasActiveScenario ? `Active: ${activeScenario}` : 'State: Nominal'}
          </span>
          <button
            type="button"
            onClick={handleReset}
            disabled={!hasActiveScenario}
            className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-xs font-medium text-[#182230] hover:bg-[#F5F7FA] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#27845A]" />
            Reset to healthy
          </button>
        </div>
      </div>

      {/* Preview & Confirmation Box */}
      {previewTarget && (
        <div className="rounded-lg border border-[#344B67]/35 bg-white p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#182230]">
              <AlertTriangle className="h-4 w-4 text-[#B7791F]" />
              Scenario Preview: {previewTarget.name}
            </span>
            <span className="rounded border border-[#E4E7EC] bg-[#F5F7FA] px-2 py-0.5 font-mono text-[10px] text-[#667085]">
              Preset Scenario · Deterministic
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 rounded border border-[#E4E7EC] bg-[#F5F7FA] p-3">
            <p>
              <span className="text-[#667085]">Target device:</span>{' '}
              <span className="font-medium text-[#182230]">{deviceName}</span>
            </p>
            <p>
              <span className="text-[#667085]">Affected component:</span>{' '}
              <span className="font-medium text-[#182230]">{previewTarget.affectedComponent}</span>
            </p>
            <p>
              <span className="text-[#667085]">Expected telemetry:</span>{' '}
              <span className="font-mono text-[#182230]">{previewTarget.expectedMetrics}</span>
            </p>
            <p>
              <span className="text-[#667085]">Reset method:</span>{' '}
              <span className="text-[#182230]">{previewTarget.resetBehavior}</span>
            </p>
          </div>
          <p className="text-[11px] text-[#667085]">
            Note: Injecting updates simulated telemetry only. Argus Sentinel creates or updates an incident after receiving and correlating the synced telemetry.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={activeScenario === previewTarget.id}
              onClick={handleConfirmInject}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#C44747] px-3 py-1.5 font-semibold text-white hover:bg-[#A63838] disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5" />
              {activeScenario === previewTarget.id ? 'Already Active' : 'Inject simulated failure'}
            </button>
            <button
              type="button"
              onClick={() => setPreviewId(null)}
              className="rounded-md border border-[#E4E7EC] bg-white px-3 py-1.5 font-medium text-[#667085] hover:bg-[#F5F7FA]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Scenario Catalogue */}
      <div className="grid gap-3 md:grid-cols-2">
        {scenarios.map((sc) => {
          const isActive = activeScenario === sc.id;
          const isPreviewed = previewId === sc.id;
          const lifecycle = isActive ? 'Active' : isPreviewed ? 'Previewed' : 'Available';
          return (
            <div
              key={sc.id}
              className={`rounded-lg border bg-white p-4 space-y-2 text-xs ${
                isActive ? 'border-[#B7791F]' : 'border-[#E4E7EC]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-[10px] uppercase text-[#54799F]">
                    {sc.category} · {sc.id}
                  </span>
                  <h4 className="font-display text-sm font-semibold text-[#182230]">{sc.name}</h4>
                </div>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                    isActive
                      ? 'border-[#B7791F]/40 bg-[#B7791F]/10 text-[#B7791F]'
                      : isPreviewed
                      ? 'border-[#344B67]/40 bg-[#344B67]/10 text-[#344B67]'
                      : 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]'
                  }`}
                >
                  {lifecycle}
                </span>
              </div>
              <p className="text-[#667085]">{sc.description}</p>
              <p className="font-mono text-[11px] text-[#182230]">
                Impact: {sc.expectedMetrics} ({sc.expectedIncidentType})
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  disabled={isActive}
                  onClick={() => setPreviewId(sc.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#344B67]/30 bg-white px-2.5 py-1 font-medium text-[#344B67] hover:bg-[#344B67] hover:text-white disabled:opacity-50"
                >
                  <Eye className="h-3 w-3" />
                  {isActive ? 'Currently Active' : 'Preview scenario'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Operational Scenario Events */}
      {events.length > 0 && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-4 space-y-2 text-xs">
          <p className="font-semibold text-[#182230]">Simulator Operational Events</p>
          <div className="divide-y divide-[#E4E7EC]">
            {events.map((ev) => (
              <div key={ev.id} className="py-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#182230]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#54799F] shrink-0" />
                  <code className="font-mono text-[10px] text-[#344B67]">{ev.type}</code>
                  <span>{ev.detail}</span>
                </span>
                <span className="font-mono text-[10px] text-[#667085] shrink-0">{ev.timestamp}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
