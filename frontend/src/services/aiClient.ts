import type { User } from 'firebase/auth';

const AI_RUNTIME_URL = (import.meta.env.VITE_ARGUS_AI_RUNTIME_URL || 'http://127.0.0.1:8787').replace(
  /\/$/,
  ''
);

export interface AIChatResponse {
  content: string;
  model: string;
  provider: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  references?: string[];
  advisory_only: boolean;
}

export interface IncidentAIAnalysis {
  incident_summary: string;
  severity: string;
  probable_root_cause: string;
  confirmed_facts: string[];
  ai_hypotheses: string[];
  supporting_evidence: string[];
  confidence_level: number;
  recommended_investigation_steps: string[];
  recommended_remediation: string;
  related_references: string[];
  advisory_only: boolean;
}

export interface AISettingsPayload {
  enabled: boolean;
  assistant_enabled: boolean;
  incident_analysis_enabled: boolean;
  diagnostics_enabled: boolean;
  max_requests_per_minute: number;
  configured_model: string;
}

export interface AIStatusResponse {
  settings: AISettingsPayload;
  observability: {
    request_count: number;
    total_tokens: number;
    last_success_at: string | null;
    last_error: string | null;
    recent_events: Record<string, unknown>[];
  };
  availability: {
    available: boolean;
    provider: string;
    model: string;
    discovered_models: string[];
    error: string | null;
  };
}

async function authHeaders(user: User): Promise<Record<string, string>> {
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function postAI<T>(user: User, path: string, body: Record<string, unknown>): Promise<T> {
  const headers = await authHeaders(user);
  const resp = await fetch(`${AI_RUNTIME_URL}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || `AI request failed (${resp.status})`);
  }
  return data as T;
}

export async function fetchAISettings(): Promise<AIStatusResponse> {
  const resp = await fetch(`${AI_RUNTIME_URL}/api/ai/settings`);
  if (!resp.ok) {
    throw new Error(`AI runtime unavailable (${resp.status})`);
  }
  return resp.json();
}

export async function updateAISettings(
  user: User,
  orgId: string,
  role: string,
  settings: AISettingsPayload
): Promise<{ settings: AISettingsPayload }> {
  return postAI(user, '/api/ai/settings', {
    actorUid: user.uid,
    actorOrgId: orgId,
    orgId,
    role,
    settings,
  });
}

export async function testAIConnectivity(user: User, orgId: string) {
  return postAI<AIStatusResponse['availability']>(user, '/api/ai/test', {
    actorUid: user.uid,
    actorOrgId: orgId,
    orgId,
  });
}

export async function sendAIChat(
  user: User,
  orgId: string,
  prompt: string,
  context: Record<string, unknown>,
  history: { role: string; content: string }[]
): Promise<AIChatResponse> {
  return postAI<AIChatResponse>(user, '/api/ai/chat', {
    actorUid: user.uid,
    actorOrgId: orgId,
    orgId,
    prompt,
    context,
    history,
  });
}

export async function analyzeIncidentWithAI(
  user: User,
  orgId: string,
  incident: Record<string, unknown>
): Promise<{ analysis: IncidentAIAnalysis; cached: boolean }> {
  return postAI(user, '/api/ai/incident', {
    actorUid: user.uid,
    actorOrgId: orgId,
    orgId,
    incident,
  });
}

export async function decideRecoveryPlan(
  user: User,
  orgId: string,
  planId: string,
  approve: boolean
): Promise<{
  plan: Record<string, unknown>;
  command: Record<string, unknown> | null;
  idempotent: boolean;
  correlationId?: string;
}> {
  return postAI(user, '/api/recovery/decide', {
    orgId,
    planId,
    approve,
  });
}
