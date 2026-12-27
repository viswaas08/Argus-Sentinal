import type { User } from 'firebase/auth';
import { getAiWorkerUrl } from './ai/workerAiClient';

export function getBackendBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_ARGUS_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  return getAiWorkerUrl() || 'https://argus-adaption-ai-proxy.onrender.com';
}

async function apiRequest<T>(
  user: User,
  path: string,
  init: { method: string; body?: Record<string, unknown> }
): Promise<T> {
  const baseUrl = getBackendBaseUrl();
  if (!baseUrl) {
    throw new Error('Backend URL is not configured. Set VITE_ARGUS_BACKEND_URL or bind it in Settings.');
  }
  const token = await user.getIdToken();
  const resp = await fetch(`${baseUrl}${path}`, {
    method: init.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = (await resp.json().catch(() => ({}))) as T & {
    error?: { code?: string; message?: string; correlationId?: string };
  };
  if (!resp.ok) {
    throw new Error(
      data?.error?.message || `Backend request failed (HTTP ${resp.status})`
    );
  }
  return data;
}

export function createMachineEnrollment(
  user: User,
  orgId: string,
  params: { name: string; environment: string }
) {
  return apiRequest<{
    enrollmentId: string;
    agentId: string;
    code: string;
    expiresAt: string;
  }>(user, `/api/v1/orgs/${encodeURIComponent(orgId)}/enrollments`, {
    method: 'POST',
    body: params,
  });
}

export function acknowledgeIncidentApi(
  user: User,
  orgId: string,
  incidentId: string,
  comment?: string
) {
  return apiRequest<{ ok: boolean }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/incidents/${encodeURIComponent(incidentId)}/ack`,
    { method: 'POST', body: { comment } }
  );
}

export function approveIncidentRestartApi(
  user: User,
  orgId: string,
  incidentId: string,
  params: { agentId: string; action: 'restart_service'; target: string }
) {
  return apiRequest<{ ok: boolean; commandId: string }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/incidents/${encodeURIComponent(incidentId)}/approve`,
    { method: 'POST', body: params }
  );
}

export function revokeMachineApi(user: User, orgId: string, agentId: string) {
  return apiRequest<{ ok: boolean }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/agents/${encodeURIComponent(agentId)}/revoke`,
    { method: 'POST' }
  );
}

export function explainIncidentApi(user: User, orgId: string, incidentId: string) {
  return apiRequest<{
    ok: boolean;
    advisoryOnly: boolean;
    model: string;
    explanation: string;
  }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/incidents/${encodeURIComponent(incidentId)}/explain`,
    { method: 'POST' }
  );
}

export function saveAlertSettingsApi(
  user: User,
  orgId: string,
  settings: { emails: string[]; telegramChatIds: string[]; enabled: boolean; aiEnabled: boolean }
) {
  return apiRequest<{ ok: boolean }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/settings/alerts`,
    { method: 'PUT', body: settings }
  );
}

export function sendTestAlertApi(user: User, orgId: string) {
  return apiRequest<{ ok: boolean }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/alerts/test`,
    { method: 'POST' }
  );
}

export function updateDeviceApi(
  user: User,
  orgId: string,
  agentId: string,
  patch: { name?: string; environment?: 'Production' | 'Staging' | 'Testing' | 'Development' }
) {
  return apiRequest<{ ok: boolean }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/agents/${encodeURIComponent(agentId)}`,
    { method: 'PATCH', body: patch }
  );
}

export function reEnrollDeviceApi(user: User, orgId: string, agentId: string) {
  return apiRequest<{ enrollmentId: string; agentId: string; code: string; expiresAt: string }>(
    user,
    `/api/v1/orgs/${encodeURIComponent(orgId)}/agents/${encodeURIComponent(agentId)}/re-enroll`,
    { method: 'POST' }
  );
}
