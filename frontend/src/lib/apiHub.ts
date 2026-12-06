export type ExecutionMode = 'browser_direct' | 'oauth_pkce' | 'trusted_runtime' | 'host_agent';
export type IntegrationLifecycleStatus =
  | 'draft'
  | 'authorization_pending'
  | 'connected_unverified'
  | 'testing'
  | 'active'
  | 'degraded'
  | 'reauthorization_required'
  | 'disabled'
  | 'revoked'
  | 'error';
export type ApiProtocol = 'rest' | 'graphql';
export type ApiAuthType = 'none' | 'api_key_ref' | 'bearer_ref' | 'oauth_pkce';

export interface CatalogApiEntry {
  id: string;
  name: string;
  provider: string;
  category: string;
  protocol: ApiProtocol;
  executionMode: ExecutionMode;
  authType: ApiAuthType;
  corsVerified: boolean;
  baseUrl: string;
  docsUrl: string;
  termsUrl: string;
  defaultPath: string;
  rateLimitNote: string;
  lastReviewed: string;
  verificationStatus: 'official' | 'reviewed_public' | 'custom_unverified';
  description: string;
}

export interface ParsedOpenApiOperation {
  operationId: string;
  method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  summary: string;
  isWrite: boolean;
}

export interface ParsedOpenApiSpec {
  title: string;
  version: string;
  serverUrl: string;
  operations: ParsedOpenApiOperation[];
}

export interface ProposedConnectorEndpoint {
  endpointId: string;
  method: 'GET';
  relativePath: string;
  purpose: string;
  verified: false;
  simulated?: boolean;
}

export const SIMULATION_APP_1_DRAFT_TEMPLATE = {
  displayName: 'Simulation Application 1',
  providerId: 'custom-rest',
  protocol: 'rest' as ApiProtocol,
  executionMode: 'host_agent' as ExecutionMode,
  authType: 'none' as ApiAuthType,
  baseUrl: 'http://localhost:8080',
  status: 'draft' as IntegrationLifecycleStatus,
  endpoints: [
    {
      endpointId: 'app-health',
      method: 'GET',
      relativePath: '/api/health',
      purpose: 'Application health (proposed; unverified)',
      verified: false,
    },
    {
      endpointId: 'app-status',
      method: 'GET',
      relativePath: '/api/status',
      purpose: 'Operational status (proposed; unverified)',
      verified: false,
    },
    {
      endpointId: 'mock-db-health',
      method: 'GET',
      relativePath: '/api/mock-db/health',
      purpose: 'Mock database health (proposed; simulated/unverified)',
      verified: false,
      simulated: true,
    },
  ] as ProposedConnectorEndpoint[],
};

export const PUBLIC_API_CATALOG: CatalogApiEntry[] = [
  {
    id: 'github-status',
    name: 'GitHub Status API',
    provider: 'GitHub',
    category: 'Status & Uptime',
    protocol: 'rest',
    executionMode: 'browser_direct',
    authType: 'none',
    corsVerified: true,
    baseUrl: 'https://www.githubstatus.com',
    docsUrl: 'https://www.githubstatus.com/api',
    termsUrl: 'https://docs.github.com/site-policy/github-terms/github-terms-of-service',
    defaultPath: '/api/v2/summary.json',
    rateLimitNote: 'Public read-only status JSON; keep polling >= 60s',
    lastReviewed: '2026-12-05',
    verificationStatus: 'reviewed_public',
    description: 'Read-only GitHub platform component and incident summary (CORS-enabled).',
  },
  {
    id: 'cloudflare-status',
    name: 'Cloudflare Status API',
    provider: 'Cloudflare',
    category: 'Status & Uptime',
    protocol: 'rest',
    executionMode: 'browser_direct',
    authType: 'none',
    corsVerified: true,
    baseUrl: 'https://www.cloudflarestatus.com',
    docsUrl: 'https://www.cloudflarestatus.com/api',
    termsUrl: 'https://www.cloudflare.com/terms/',
    defaultPath: '/api/v2/summary.json',
    rateLimitNote: 'Public Statuspage v2 JSON endpoint',
    lastReviewed: '2026-12-05',
    verificationStatus: 'reviewed_public',
    description: 'Cloudflare network component status and active incidents (CORS-enabled).',
  },
  {
    id: 'github-rest-oauth',
    name: 'GitHub REST API (PKCE / Runtime)',
    provider: 'GitHub',
    category: 'Source Control & CI/CD',
    protocol: 'rest',
    executionMode: 'trusted_runtime',
    authType: 'bearer_ref',
    corsVerified: false,
    baseUrl: 'https://api.github.com',
    docsUrl: 'https://docs.github.com/en/rest',
    termsUrl: 'https://docs.github.com/site-policy/github-terms/github-terms-of-service',
    defaultPath: '/rate_limit',
    rateLimitNote: '60 req/hr unauthenticated, 5000 req/hr authenticated',
    lastReviewed: '2026-12-05',
    verificationStatus: 'official',
    description: 'Authenticated repository, workflow, and release telemetry via trusted runtime credential ref.',
  },
  {
    id: 'pagerduty-events',
    name: 'PagerDuty REST API',
    provider: 'PagerDuty',
    category: 'Incident Management',
    protocol: 'rest',
    executionMode: 'trusted_runtime',
    authType: 'api_key_ref',
    corsVerified: false,
    baseUrl: 'https://api.pagerduty.com',
    docsUrl: 'https://developer.pagerduty.com/api-reference/',
    termsUrl: 'https://www.pagerduty.com/terms-of-service/',
    defaultPath: '/incidents?limit=10',
    rateLimitNote: 'Requires trusted runtime API token reference',
    lastReviewed: '2026-12-05',
    verificationStatus: 'official',
    description: 'Sync PagerDuty incident state via local trusted runtime (secrets never enter browser).',
  },
];

const PRIVATE_OR_LOCAL_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
]);

export function validateApiBaseUrl(
  rawUrl: string,
  options?: { allowBoundHostAgentLocal?: boolean }
): { valid: boolean; normalized?: string; unencrypted?: boolean; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: false, error: 'Base URL is required.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL syntax.' };
  }
  const allowLocalHttp = Boolean(options?.allowBoundHostAgentLocal);
  if (parsed.protocol !== 'https:' && !(allowLocalHttp && parsed.protocol === 'http:')) {
    return { valid: false, error: 'Only https:// endpoints are permitted by default.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Embedded credentials in URLs are forbidden.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowLocalHttp) {
    if (
      PRIVATE_OR_LOCAL_HOSTS.has(host) ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return { valid: false, error: `Blocked loopback/private/metadata host '${host}'.` };
    }
  } else if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { valid: false, error: `Blocked cloud metadata host '${host}'.` };
  }
  return {
    valid: true,
    normalized: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`,
    unencrypted: parsed.protocol === 'http:',
  };
}

export function parseOpenApiDocument(rawJson: string): ParsedOpenApiSpec {
  if (rawJson.length > 512 * 1024) {
    throw new Error('OpenAPI specification exceeds 512 KB safety limit.');
  }
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('OpenAPI document must be valid JSON.');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('OpenAPI root must be a JSON object.');
  }
  const openApiVer = typeof doc.openapi === 'string' ? doc.openapi : typeof doc.swagger === 'string' ? doc.swagger : '';
  if (!openApiVer) {
    throw new Error('Missing "openapi" or "swagger" version field.');
  }
  const info = (doc.info as Record<string, unknown>) || {};
  const servers = Array.isArray(doc.servers) ? (doc.servers as Array<Record<string, unknown>>) : [];
  const serverUrl = typeof servers[0]?.url === 'string' ? servers[0].url : '';
  if (serverUrl) {
    const urlCheck = validateApiBaseUrl(serverUrl);
    if (!urlCheck.valid) {
      throw new Error(`Invalid OpenAPI server URL: ${urlCheck.error}`);
    }
  }

  const paths = (doc.paths as Record<string, Record<string, unknown>>) || {};
  const operations: ParsedOpenApiOperation[] = [];
  const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

  for (const [pathKey, methodsObj] of Object.entries(paths)) {
    if (!methodsObj || typeof methodsObj !== 'object') continue;
    for (const [methodKey, opVal] of Object.entries(methodsObj)) {
      const upper = methodKey.toUpperCase();
      if (!allowedMethods.has(upper) || !opVal || typeof opVal !== 'object') continue;
      const op = opVal as Record<string, unknown>;
      operations.push({
        operationId: typeof op.operationId === 'string' ? op.operationId : `${upper.toLowerCase()}_${pathKey}`,
        method: upper as ParsedOpenApiOperation['method'],
        path: pathKey,
        summary: typeof op.summary === 'string' ? op.summary : `${upper} ${pathKey}`,
        isWrite: upper !== 'GET' && upper !== 'HEAD',
      });
    }
  }

  if (operations.length === 0) {
    throw new Error('No valid HTTP operations found in OpenAPI paths.');
  }

  return {
    title: typeof info.title === 'string' ? info.title : 'Imported OpenAPI Spec',
    version: typeof info.version === 'string' ? info.version : openApiVer,
    serverUrl,
    operations: operations.slice(0, 100),
  };
}

export function sanitizeHeadersForDisplay(headers: Record<string, string>): Record<string, string> {
  const blocked = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key']);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    out[k] = blocked.has(k.toLowerCase()) ? '[REDACTED]' : v;
  }
  return out;
}

export function extractJsonPathValue(obj: unknown, dotPath: string): unknown {
  const parts = dotPath
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export async function generatePkceChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
