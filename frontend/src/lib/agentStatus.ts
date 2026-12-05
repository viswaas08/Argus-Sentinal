export type DerivedAgentStatus = 'online' | 'degraded' | 'offline' | 'pending' | 'revoked';

export function deriveAgentStatus(
  storedStatus: string | undefined,
  lastHeartbeatIso: string | undefined,
  nowMs: number = Date.now()
): DerivedAgentStatus {
  if (storedStatus === 'revoked') return 'revoked';
  if (storedStatus === 'pending') return 'pending';
  if (!lastHeartbeatIso) return 'offline';

  const lastMs = Date.parse(lastHeartbeatIso);
  if (Number.isNaN(lastMs)) return 'offline';

  const ageSeconds = (nowMs - lastMs) / 1000;
  if (ageSeconds <= 90) return 'online';
  if (ageSeconds <= 300) return 'degraded';
  return 'offline';
}
