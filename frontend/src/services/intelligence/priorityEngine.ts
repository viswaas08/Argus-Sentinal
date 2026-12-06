import { computeEwma, robustZScore } from '../analytics/numerical';

export type PriorityBand = 'P1' | 'P2' | 'P3' | 'P4' | 'P5';
export type VerificationOutcome =
  | 'successful'
  | 'partially_successful'
  | 'failed'
  | 'recurrence_detected'
  | 'inconclusive';

export interface PriorityResult {
  score: number;
  band: PriorityBand;
  escalated: boolean;
  reason: string;
}

export function calculatePriority(
  severity: number,
  businessImpact: number,
  urgency: number,
  escalationOverride?: 'confirmed_data_loss' | 'critical_security_incident' | 'complete_critical_outage'
): PriorityResult {
  const s = Math.max(1, Math.min(5, severity));
  const b = Math.max(1, Math.min(5, businessImpact));
  const u = Math.max(1, Math.min(5, urgency));

  if (escalationOverride) {
    return {
      score: 5.0,
      band: 'P1',
      escalated: true,
      reason: `Escalated to P1 due to ${escalationOverride}`,
    };
  }

  const score = Math.round((0.40 * s + 0.35 * b + 0.25 * u) * 100) / 100;
  let band: PriorityBand = 'P5';
  if (score >= 4.5) band = 'P1';
  else if (score >= 3.5) band = 'P2';
  else if (score >= 2.5) band = 'P3';
  else if (score >= 1.5) band = 'P4';

  return {
    score,
    band,
    escalated: false,
    reason: `Computed P=${score.toFixed(2)} (S=${s}, B=${b}, U=${u})`,
  };
}

export interface BrowserAnomalyResult {
  anomalous: boolean;
  applicationId: string;
  metricName: string;
  observedValue: number;
  robustZ: number | null;
  ewma: number | null;
  unhealthyDependencies: string[];
  detectionMethod: string;
  priority: PriorityResult;
}

export function evaluateBrowserDetection(
  applicationId: string,
  metricName: string,
  observedValue: number,
  history: number[],
  dependencyStates: Record<string, string> = {},
  staticUpperThreshold?: number
): BrowserAnomalyResult {
  const z = robustZScore(observedValue, history);
  const ewma = computeEwma([...history, observedValue]);
  const unhealthyDependencies = Object.entries(dependencyStates)
    .filter(([, state]) => state && state.toLowerCase() !== 'healthy')
    .map(([dep]) => dep);

  const staticBreach =
    typeof staticUpperThreshold === 'number' && observedValue >= staticUpperThreshold;
  const zBreach = z !== null && Math.abs(z) >= 3.5;
  const anomalous = staticBreach || zBreach || unhealthyDependencies.length > 0;

  const severity = staticBreach || unhealthyDependencies.length > 1 ? 4 : anomalous ? 3 : 1;
  const priority = calculatePriority(severity, anomalous ? 3 : 1, anomalous ? 3 : 1);

  return {
    anomalous,
    applicationId,
    metricName,
    observedValue,
    robustZ: z === null ? null : Math.round(z * 100) / 100,
    ewma,
    unhealthyDependencies,
    detectionMethod: staticBreach
      ? 'static_threshold'
      : zBreach
      ? 'robust_zscore'
      : unhealthyDependencies.length > 0
      ? 'dependency_correlation'
      : 'nominal',
    priority,
  };
}

export function evaluateRecoveryVerification(params: {
  freshHealthOk: boolean | null;
  freshMetricsOk: boolean | null;
  dependenciesHealthy: boolean | null;
  recurrenceDetected: boolean;
}): VerificationOutcome {
  if (params.recurrenceDetected) return 'recurrence_detected';
  if (params.freshHealthOk === null && params.freshMetricsOk === null) return 'inconclusive';
  if (params.freshHealthOk === false) return 'failed';
  if (params.freshHealthOk && params.freshMetricsOk !== false && params.dependenciesHealthy !== false) {
    return 'successful';
  }
  return 'partially_successful';
}

export interface BrowserRecoveryRecommendation {
  operationId: string;
  title: string;
  reason: string;
  riskLevel: 'low' | 'medium' | 'high';
  requiresHumanApproval: true;
  executionEnabled: false;
  suggestedSteps: string[];
}

export interface BrowserIssueAnalysis {
  applicationId: string;
  severityLabel: PriorityBand;
  priorityScore: number;
  problemSummary: string;
  evidence: string[];
  recommendations: BrowserRecoveryRecommendation[];
  generatedBy: 'deterministic_browser_engine';
}

export function analyzeBrowserIssueAndRecommendRecovery(params: {
  applicationId: string;
  displayName: string;
  state: string;
  lastHttpStatus: number | null;
  lastError: string | null;
  corsRestricted: boolean;
  dependencies: Record<string, string>;
  anomaly: BrowserAnomalyResult | null;
}): BrowserIssueAnalysis | null {
  const isHealthy = params.state === 'healthy' && !params.anomaly?.anomalous;
  if (isHealthy || params.state === 'unknown') {
    return null;
  }

  const evidence: string[] = [];
  const recommendations: BrowserRecoveryRecommendation[] = [];
  let severity = 2;
  let businessImpact = 2;
  let urgency = 2;
  let problemSummary = `${params.displayName} reported state '${params.state}'.`;

  if (params.corsRestricted) {
    severity = 3;
    urgency = 3;
    problemSummary = `${params.displayName} could not be polled from the browser due to CORS or unreachable HTTPS origin.`;
    evidence.push(params.lastError || 'Fetch threw TypeError (CORS or network block)');
    recommendations.push({
      operationId: 'verify_cors_and_tls',
      title: 'Enable CORS for Firebase Hosting Origin or Route via Local Runtime',
      reason: 'Browser fetch requires Access-Control-Allow-Origin for https://argus-sentinal.web.app.',
      riskLevel: 'low',
      requiresHumanApproval: true,
      executionEnabled: false,
      suggestedSteps: [
        'Add Access-Control-Allow-Origin: https://argus-sentinal.web.app on the application HTTPS endpoint.',
        'If the API is private or CORS-restricted by policy, switch its mode in API Hub to Trusted Local Runtime.',
      ],
    });
  } else if (params.lastHttpStatus === 429) {
    severity = 2;
    urgency = 3;
    problemSummary = `${params.displayName} is rate-limiting monitoring requests (HTTP 429).`;
    evidence.push(params.lastError || 'HTTP 429 Too Many Requests');
    recommendations.push({
      operationId: 'increase_poll_interval',
      title: 'Increase Polling Interval & Honor Retry-After',
      reason: 'Current polling frequency exceeds the upstream API rate limit.',
      riskLevel: 'low',
      requiresHumanApproval: true,
      executionEnabled: false,
      suggestedSteps: [
        'Increase healthIntervalMs / metricsIntervalMs to >= 60000 ms in the integration settings.',
      ],
    });
  } else if (params.lastHttpStatus !== null && params.lastHttpStatus >= 500) {
    severity = 4;
    businessImpact = 4;
    urgency = 4;
    problemSummary = `${params.displayName} returned server error HTTP ${params.lastHttpStatus}.`;
    evidence.push(`HTTP status ${params.lastHttpStatus}`);
    recommendations.push({
      operationId: 'restart_unhealthy_service',
      title: 'Inspect Application Logs & Approve Registered Service Restart',
      reason: `Repeated HTTP ${params.lastHttpStatus} responses indicate backend service failure.`,
      riskLevel: 'medium',
      requiresHumanApproval: true,
      executionEnabled: false,
      suggestedSteps: [
        'Review recent application error logs and dependency health.',
        'Approve a registered recovery plan in Recovery Center (never executed automatically).',
      ],
    });
  }

  if (params.anomaly?.unhealthyDependencies.length) {
    severity = Math.max(severity, 4);
    businessImpact = Math.max(businessImpact, 4);
    urgency = Math.max(urgency, 4);
    const deps = params.anomaly.unhealthyDependencies.join(', ');
    problemSummary = `${params.displayName} has unhealthy dependencies: ${deps}.`;
    evidence.push(`Unhealthy dependencies: ${deps}`);
    recommendations.push({
      operationId: 'verify_dependency_connectivity',
      title: `Restore Unhealthy Dependency (${deps})`,
      reason: `Dependency check reported non-healthy state for ${deps}.`,
      riskLevel: 'medium',
      requiresHumanApproval: true,
      executionEnabled: false,
      suggestedSteps: [
        `Check connection pool, credentials, and reachability for: ${deps}.`,
        'Re-run /api/monitoring/health after remediation to verify recovery.',
      ],
    });
  }

  if (params.anomaly?.anomalous && params.anomaly.robustZ !== null && Math.abs(params.anomaly.robustZ) >= 3.5) {
    severity = Math.max(severity, 3);
    evidence.push(
      `${params.anomaly.metricName}=${params.anomaly.observedValue} (robustZ=${params.anomaly.robustZ}, EWMA=${params.anomaly.ewma})`
    );
    recommendations.push({
      operationId: 'investigate_latency_regression',
      title: 'Investigate Latency / Saturation Regression',
      reason: `Observed ${params.anomaly.metricName} deviated significantly from rolling median baseline.`,
      riskLevel: 'low',
      requiresHumanApproval: true,
      executionEnabled: false,
      suggestedSteps: [
        'Inspect slow database queries, thread-pool saturation, or recent deployments.',
      ],
    });
  }

  const priority = calculatePriority(severity, businessImpact, urgency);
  return {
    applicationId: params.applicationId,
    severityLabel: priority.band,
    priorityScore: priority.score,
    problemSummary,
    evidence,
    recommendations,
    generatedBy: 'deterministic_browser_engine',
  };
}
