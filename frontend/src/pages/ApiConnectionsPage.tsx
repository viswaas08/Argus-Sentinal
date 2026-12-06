import React, { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  ExternalLink,
  FileJson,
  Globe,
  Key,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import {
  ApiAuthType,
  ApiProtocol,
  CatalogApiEntry,
  ExecutionMode,
  extractJsonPathValue,
  generatePkceChallenge,
  ParsedOpenApiOperation,
  parseOpenApiDocument,
  PUBLIC_API_CATALOG,
  SIMULATION_APP_1_DRAFT_TEMPLATE,
  sanitizeHeadersForDisplay,
  validateApiBaseUrl,
} from '../lib/apiHub';

interface ApiConnectionDoc {
  id: string;
  orgId: string;
  displayName: string;
  providerId: string;
  baseUrl: string;
  protocol: ApiProtocol;
  executionMode: ExecutionMode;
  authType: ApiAuthType;
  credentialRef?: string;
  allowedDomains?: string[];
  status: string;
  lastTestAt?: { toDate?: () => Date } | null;
  lastSuccessAt?: { toDate?: () => Date } | null;
  lastErrorCode?: string;
}

interface MappingDoc {
  id: string;
  connectionId: string;
  sourcePath: string;
  targetEntity: string;
  approved: boolean;
}

export function ApiConnectionsPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useTenant();
  const orgId = activeWorkspace?.org.id;
  const canEdit =
    activeWorkspace?.role === 'owner' ||
    activeWorkspace?.role === 'admin' ||
    activeWorkspace?.role === 'manager';

  const [tab, setTab] = useState<'connections' | 'catalog' | 'custom' | 'explorer' | 'mappings'>('connections');
  const [connections, setConnections] = useState<ApiConnectionDoc[]>([]);
  const [mappings, setMappings] = useState<MappingDoc[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Custom / OpenAPI form
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [protocol, setProtocol] = useState<ApiProtocol>('rest');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('browser_direct');
  const [targetAgentId, setTargetAgentId] = useState('');
  const [targetMachineId, setTargetMachineId] = useState('');
  const [authType, setAuthType] = useState<ApiAuthType>('none');
  const [credentialRef, setCredentialRef] = useState('');
  const [openApiText, setOpenApiText] = useState('');
  const [importedOps, setImportedOps] = useState<ParsedOpenApiOperation[]>([]);

  // Explorer state
  const [selectedConnId, setSelectedConnId] = useState('');
  const [reqMethod, setReqMethod] = useState<'GET' | 'HEAD' | 'POST'>('GET');
  const [reqPath, setReqPath] = useState('/api/v2/summary.json');
  const [reqBody, setReqBody] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResponse, setTestResponse] = useState<{
    ok: boolean;
    status: number;
    elapsedMs: number;
    headers: Record<string, string>;
    bodyText: string;
    bodyJson: unknown;
    error?: string;
    corsBlocked?: boolean;
  } | null>(null);

  // Mapping state
  const [mapSourcePath, setMapSourcePath] = useState('status.description');
  const [mapTargetEntity, setMapTargetEntity] = useState('service_status');

  useEffect(() => {
    const firestore = db;
    if (!firestore || !orgId) return;
    const unsubConns = onSnapshot(
      query(collection(firestore, 'organizations', orgId, 'api_connections'), orderBy('createdAt', 'desc')),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApiConnectionDoc);
        setConnections(docs);
        if (!selectedConnId && docs.length > 0) {
          setSelectedConnId(docs[0].id);
        }
      },
      (err) => setError(err.message)
    );
    const unsubMaps = onSnapshot(
      collection(firestore, 'organizations', orgId, 'api_response_mappings'),
      (snap) => setMappings(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MappingDoc)),
      () => undefined
    );
    return () => {
      unsubConns();
      unsubMaps();
    };
  }, [orgId, selectedConnId]);

  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return PUBLIC_API_CATALOG;
    return PUBLIC_API_CATALOG.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.provider.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [searchTerm]);

  const selectedConnection = connections.find((c) => c.id === selectedConnId) || null;

  const logApiAudit = async (action: string, details: Record<string, unknown>) => {
    const firestore = db;
    if (!firestore || !orgId || !user) return;
    await addDoc(collection(firestore, 'organizations', orgId, 'api_audit_logs'), {
      orgId,
      actorUid: user.uid,
      action,
      details,
      createdAt: serverTimestamp(),
    });
  };

  const handleConnectCatalogItem = async (entry: CatalogApiEntry) => {
    const firestore = db;
    if (!firestore || !orgId || !user || !canEdit) return;
    setError(null);
    try {
      const domain = new URL(entry.baseUrl).hostname;
      const docRef = await addDoc(collection(firestore, 'organizations', orgId, 'api_connections'), {
        orgId,
        providerId: entry.id,
        displayName: entry.name,
        baseUrl: entry.baseUrl,
        protocol: entry.protocol,
        executionMode: entry.executionMode,
        authType: entry.authType,
        credentialRef: entry.authType === 'none' ? '' : `env:${entry.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TOKEN`,
        allowedDomains: [domain],
        status: 'not_connected',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logApiAudit('api_connection_created', { connectionId: docRef.id, providerId: entry.id });
      setSelectedConnId(docRef.id);
      setReqPath(entry.defaultPath);
      setTab('explorer');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API connection.');
    }
  };

  const handleParseOpenApi = () => {
    setError(null);
    try {
      const parsed = parseOpenApiDocument(openApiText);
      if (!displayName) setDisplayName(parsed.title);
      if (!baseUrl && parsed.serverUrl) setBaseUrl(parsed.serverUrl);
      setImportedOps(parsed.operations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse OpenAPI spec.');
    }
  };

  const handleLoadSimulationApp1Draft = () => {
    setError(null);
    setDisplayName(SIMULATION_APP_1_DRAFT_TEMPLATE.displayName);
    setBaseUrl(SIMULATION_APP_1_DRAFT_TEMPLATE.baseUrl);
    setProtocol(SIMULATION_APP_1_DRAFT_TEMPLATE.protocol);
    setExecutionMode(SIMULATION_APP_1_DRAFT_TEMPLATE.executionMode);
    setAuthType(SIMULATION_APP_1_DRAFT_TEMPLATE.authType);
    if (!targetMachineId) setTargetMachineId('machine-1');
    if (!targetAgentId) setTargetAgentId('agent-machine-1');
    setImportedOps(
      SIMULATION_APP_1_DRAFT_TEMPLATE.endpoints.map((ep) => ({
        operationId: ep.endpointId,
        method: ep.method,
        path: ep.relativePath,
        summary: ep.purpose,
        isWrite: false,
      }))
    );
  };

  const handleCreateCustomApi = async (e: React.FormEvent) => {
    e.preventDefault();
    const firestore = db;
    if (!firestore || !orgId || !user || !canEdit) return;
    setError(null);
    if (executionMode === 'host_agent' && (!targetAgentId.trim() || !targetMachineId.trim())) {
      setError('Host Agent execution requires both a target Machine ID and enrolled Agent ID.');
      return;
    }
    const check = validateApiBaseUrl(baseUrl, {
      allowBoundHostAgentLocal: executionMode === 'host_agent',
    });
    if (!check.valid || !check.normalized) {
      setError(check.error || 'Invalid base URL.');
      return;
    }
    if (executionMode === 'browser_direct' && authType !== 'none') {
      setError('Secret-bearing APIs cannot use Direct Browser execution; use Trusted Local Runtime or OAuth PKCE.');
      return;
    }
    try {
      const host = new URL(check.normalized).hostname;
      const connRef = await addDoc(collection(firestore, 'organizations', orgId, 'api_connections'), {
        orgId,
        providerId: 'custom-rest',
        displayName: displayName.trim() || host,
        baseUrl: check.normalized,
        protocol,
        executionMode,
        ...(executionMode === 'host_agent'
          ? { agentId: targetAgentId.trim(), machineId: targetMachineId.trim(), unencrypted: Boolean(check.unencrypted) }
          : {}),
        authType,
        credentialRef: credentialRef.trim(),
        allowedDomains: [host],
        status: 'draft',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (importedOps.length > 0) {
        for (const op of importedOps.filter((o) => !o.isWrite).slice(0, 15)) {
          await addDoc(collection(firestore, 'organizations', orgId, 'api_operations'), {
            orgId,
            connectionId: connRef.id,
            operationId: op.operationId,
            method: op.method,
            path: op.path,
            summary: op.summary,
            isWrite: op.isWrite,
            approved: false,
          });
        }
      }
      await logApiAudit('custom_api_registered', { connectionId: connRef.id, host });
      setSelectedConnId(connRef.id);
      setTab('explorer');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register custom API.');
    }
  };

  const handleRunTest = async () => {
    if (!selectedConnection || !orgId || !user) return;
    if (reqMethod === 'POST' && !canEdit) {
      setError('Write requests require manager, admin, or owner permissions.');
      return;
    }
    setTesting(true);
    setError(null);
    setTestResponse(null);
    const fullUrl = `${selectedConnection.baseUrl.replace(/\/+$/, '')}/${reqPath.replace(/^\/+/, '')}`;
    const check = validateApiBaseUrl(fullUrl, {
      allowBoundHostAgentLocal: selectedConnection.executionMode === 'host_agent',
    });
    if (!check.valid) {
      setError(check.error || 'Blocked URL.');
      setTesting(false);
      return;
    }
    if (selectedConnection.executionMode === 'host_agent') {
      setTestResponse({
        ok: false,
        status: 0,
        elapsedMs: 0,
        headers: {},
        bodyText: '',
        bodyJson: null,
        error:
          'Host Agent-bound endpoints (e.g. machine-local http://localhost:8080) cannot be called from the browser. Dispatch the connector test job through your enrolled Host Agent via Argus Runtime.',
      });
      setTesting(false);
      return;
    }

    const started = performance.now();
    try {
      let result: typeof testResponse;
      if (selectedConnection.executionMode === 'browser_direct') {
        try {
          const resp = await fetch(fullUrl, {
            method: reqMethod,
            headers: reqMethod === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
            body: reqMethod === 'POST' && reqBody ? reqBody : undefined,
          });
          const rawText = (await resp.text()).slice(0, 65536);
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = null;
          }
          const hdrs: Record<string, string> = {};
          resp.headers.forEach((v, k) => {
            hdrs[k] = v;
          });
          result = {
            ok: resp.ok,
            status: resp.status,
            elapsedMs: Math.round(performance.now() - started),
            headers: sanitizeHeadersForDisplay(hdrs),
            bodyText: rawText,
            bodyJson: parsed,
          };
        } catch {
          result = {
            ok: false,
            status: 0,
            elapsedMs: Math.round(performance.now() - started),
            headers: {},
            bodyText: '',
            bodyJson: null,
            corsBlocked: true,
            error:
              'Browser-origin restriction (CORS) or network block prevented direct browser fetch. Switch execution mode to Trusted Local Runtime (http://127.0.0.1:8787) if your local runtime is running.',
          };
        }
      } else {
        // Mode C: route through authenticated Trusted Local Runtime gateway (no secrets in browser)
        const idToken = await user.getIdToken();
        const resp = await fetch('http://127.0.0.1:8787/api/gateway/request', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            orgId,
            url: fullUrl,
            method: reqMethod,
            allowedDomains: selectedConnection.allowedDomains || [],
            credentialRef: selectedConnection.credentialRef || '',
            body: reqMethod === 'POST' && reqBody ? reqBody : undefined,
          }),
        });
        const data = await resp.json();
        result = {
          ok: Boolean(data.ok),
          status: Number(data.status || resp.status),
          elapsedMs: Number(data.elapsedMs || Math.round(performance.now() - started)),
          headers: sanitizeHeadersForDisplay((data.headers as Record<string, string>) || {}),
          bodyText: String(data.bodyText || JSON.stringify(data)),
          bodyJson: data.bodyJson ?? null,
          error: typeof data.error === 'string' ? data.error : undefined,
        };
      }

      setTestResponse(result);
      const firestore = db;
      if (firestore) {
        await updateDoc(doc(firestore, 'organizations', orgId, 'api_connections', selectedConnection.id), {
          status: result.ok ? 'connected' : 'test_failed',
          lastTestAt: serverTimestamp(),
          ...(result.ok ? { lastSuccessAt: serverTimestamp(), lastErrorCode: '' } : { lastErrorCode: result.corsBlocked ? 'cors_blocked' : `http_${result.status}` }),
          updatedAt: serverTimestamp(),
        });
        await addDoc(collection(firestore, 'organizations', orgId, 'api_test_results'), {
          orgId,
          connectionId: selectedConnection.id,
          method: reqMethod,
          path: reqPath,
          ok: result.ok,
          status: result.status,
          elapsedMs: result.elapsedMs,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'API test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    const firestore = db;
    if (!firestore || !orgId || !user || !selectedConnection || !canEdit) return;
    const previewVal = testResponse?.bodyJson
      ? extractJsonPathValue(testResponse.bodyJson, mapSourcePath)
      : undefined;
    await addDoc(collection(firestore, 'organizations', orgId, 'api_response_mappings'), {
      orgId,
      connectionId: selectedConnection.id,
      sourcePath: mapSourcePath.trim(),
      targetEntity: mapTargetEntity.trim(),
      approved: true,
      approvedBy: user.uid,
      sampleType: typeof previewVal,
      createdAt: serverTimestamp(),
    });
    await logApiAudit('api_mapping_approved', {
      connectionId: selectedConnection.id,
      sourcePath: mapSourcePath,
      targetEntity: mapTargetEntity,
    });
  };

  const handlePreviewPkce = async () => {
    const verifier = crypto.randomUUID() + crypto.randomUUID();
    const challenge = await generatePkceChallenge(verifier);
    setTestResponse({
      ok: true,
      status: 200,
      elapsedMs: 1,
      headers: { 'x-pkce-method': 'S256' },
      bodyText: JSON.stringify({ code_challenge_method: 'S256', code_challenge: challenge }, null, 2),
      bodyJson: { code_challenge_method: 'S256', code_challenge: challenge },
    });
  };

  const handleDeleteConnection = async (connId: string) => {
    const firestore = db;
    if (!firestore || !orgId || !canEdit) return;
    await deleteDoc(doc(firestore, 'organizations', orgId, 'api_connections', connId));
    await logApiAudit('api_connection_disconnected', { connectionId: connId });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">API Connections & Public API Hub</h1>
          <p className="mt-1 text-sm text-slate-400">
            Connect reviewed public APIs (Direct Browser CORS), OAuth PKCE (<code>S256</code>), or
            secret-bearing/private APIs via your local Trusted Runtime Gateway.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['connections', 'catalog', 'custom', 'explorer', 'mappings'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                tab === t
                  ? 'bg-cyan-500 text-slate-950'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
              }`}
            >
              {t === 'custom' ? 'Custom / OpenAPI' : t}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {tab === 'connections' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Configured API Connections ({connections.length})</h2>
            <button
              onClick={() => setTab('catalog')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Browse Public Catalog
            </button>
          </div>
          {connections.length === 0 ? (
            <p className="text-xs text-slate-400">
              No API connections configured yet. Browse the Public API Catalog or register a Custom / OpenAPI integration.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">Base URL</th>
                    <th className="py-2 pr-4">Mode</th>
                    <th className="py-2 pr-4">Credential Ref</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {connections.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 pr-4 font-medium">{c.displayName}</td>
                      <td className="py-2.5 pr-4 text-slate-400">{c.baseUrl}</td>
                      <td className="py-2.5 pr-4">{c.executionMode}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-amber-300">
                        {c.credentialRef || 'none'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase">
                          {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 flex gap-2">
                        <button
                          onClick={() => {
                            setSelectedConnId(c.id);
                            setTab('explorer');
                          }}
                          className="rounded border border-slate-700 px-2 py-0.5 hover:border-cyan-500"
                        >
                          Test
                        </button>
                        {canEdit && (
                          <button
                            onClick={() => handleDeleteConnection(c.id)}
                            className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-300 hover:bg-rose-950/60"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'catalog' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search reviewed public APIs by provider, name, or category..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900 pl-9 pr-4 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {filteredCatalog.map((entry) => (
              <div key={entry.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{entry.name}</h3>
                    <p className="text-xs text-slate-400">
                      {entry.category} · {entry.executionMode} · CORS:{' '}
                      {entry.corsVerified ? 'Verified' : 'Runtime Required'}
                    </p>
                  </div>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-cyan-300">
                    {entry.verificationStatus}
                  </span>
                </div>
                <p className="text-xs text-slate-300">{entry.description}</p>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Reviewed: {entry.lastReviewed}</span>
                  <a
                    href={entry.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                  >
                    Docs <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <button
                  disabled={!canEdit}
                  onClick={() => handleConnectCatalogItem(entry)}
                  className="w-full rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  Add & Test Connection
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'custom' && (
        <form
          onSubmit={handleCreateCustomApi}
          className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileJson className="h-4 w-4 text-cyan-400" />
              Add Custom REST/GraphQL API or Import OpenAPI JSON
            </div>
            <button
              type="button"
              onClick={handleLoadSimulationApp1Draft}
              className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-cyan-300 hover:border-cyan-500"
            >
              Load Simulation App 1 (Unverified Draft)
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="API Display Name"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as ApiProtocol)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="rest">REST</option>
              <option value="graphql">GraphQL</option>
            </select>
            <select
              value={executionMode}
              onChange={(e) => setExecutionMode(e.target.value as ExecutionMode)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="browser_direct">Mode A: Direct Browser (Public CORS)</option>
              <option value="oauth_pkce">Mode B: OAuth 2.0 PKCE (S256)</option>
              <option value="trusted_runtime">Mode C: Trusted Local Runtime Gateway</option>
              <option value="host_agent">Mode D: Specific Host Agent (Machine-Local / Private LAN)</option>
            </select>
            {executionMode === 'host_agent' && (
              <>
                <input
                  value={targetMachineId}
                  onChange={(e) => setTargetMachineId(e.target.value)}
                  placeholder="Target Machine ID (e.g. machine-1)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  value={targetAgentId}
                  onChange={(e) => setTargetAgentId(e.target.value)}
                  placeholder="Enrolled Agent ID (e.g. agent-machine-1)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </>
            )}
            <select
              value={authType}
              onChange={(e) => setAuthType(e.target.value as ApiAuthType)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="none">No Authentication (Public)</option>
              <option value="bearer_ref">Bearer Token Reference (Runtime Vault)</option>
              <option value="api_key_ref">API Key Reference (Runtime Vault)</option>
              <option value="oauth_pkce">OAuth 2.0 PKCE</option>
            </select>
            <input
              value={credentialRef}
              onChange={(e) => setCredentialRef(e.target.value)}
              placeholder="Credential Ref (e.g. env:MY_API_TOKEN — never raw secret)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs text-slate-400">Optional OpenAPI 3.x / Swagger 2.0 JSON</label>
            <textarea
              rows={4}
              value={openApiText}
              onChange={(e) => setOpenApiText(e.target.value)}
              placeholder='{"openapi":"3.0.3","info":{"title":"Example","version":"1.0"},"servers":[{"url":"https://api.example.com"}],"paths":{"/health":{"get":{"summary":"Health"}}}}'
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200"
            />
            <button
              type="button"
              onClick={handleParseOpenApi}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-500"
            >
              Parse & Inspect OpenAPI Operations
            </button>
          </div>
          {importedOps.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
              Imported {importedOps.length} operations (read-only operations enabled by default).
            </div>
          )}
          <button
            type="submit"
            disabled={!canEdit}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            Save Custom API Connection
          </button>
        </form>
      )}

      {tab === 'explorer' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Globe className="h-4 w-4 text-cyan-400" />
              API Explorer & Safe Request Tester
            </div>
            <button
              type="button"
              onClick={handlePreviewPkce}
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:border-cyan-500"
            >
              <Key className="h-3 w-3" />
              Generate S256 PKCE Preview
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <select
              value={selectedConnId}
              onChange={(e) => setSelectedConnId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white sm:col-span-2"
            >
              <option value="">Select connection...</option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName} ({c.executionMode})
                </option>
              ))}
            </select>
            <select
              value={reqMethod}
              onChange={(e) => setReqMethod(e.target.value as 'GET' | 'HEAD' | 'POST')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="GET">GET</option>
              <option value="HEAD">HEAD</option>
              <option value="POST">POST (Approved Write)</option>
            </select>
            <button
              type="button"
              disabled={!selectedConnection || testing}
              onClick={handleRunTest}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {testing ? 'Sending...' : 'Send Request'}
            </button>
          </div>
          <input
            value={reqPath}
            onChange={(e) => setReqPath(e.target.value)}
            placeholder="/api/v2/summary.json"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
          />
          {reqMethod === 'POST' && (
            <textarea
              rows={3}
              value={reqBody}
              onChange={(e) => setReqBody(e.target.value)}
              placeholder='{"query":"{ viewer { login } }"}'
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-white"
            />
          )}
          {testResponse && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium">
                {testResponse.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                )}
                <span className="text-white">
                  HTTP {testResponse.status} · {testResponse.elapsedMs} ms
                </span>
              </div>
              {testResponse.error && <p className="text-xs text-amber-300">{testResponse.error}</p>}
              <pre className="max-h-72 overflow-auto text-xs text-slate-300">
                {testResponse.bodyJson
                  ? JSON.stringify(testResponse.bodyJson, null, 2)
                  : testResponse.bodyText}
              </pre>
            </div>
          )}
        </div>
      )}

      {tab === 'mappings' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Approved Response Field Mappings</h2>
          <form onSubmit={handleSaveMapping} className="grid gap-3 sm:grid-cols-3">
            <input
              value={mapSourcePath}
              onChange={(e) => setMapSourcePath(e.target.value)}
              placeholder="JSON dot-path (e.g. status.indicator)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <select
              value={mapTargetEntity}
              onChange={(e) => setMapTargetEntity(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="service_status">Argus Service Status</option>
              <option value="deployment_event">Argus Deployment Event</option>
              <option value="incident_ticket">Argus Incident / Ticket</option>
              <option value="availability_metric">Argus Availability Metric</option>
            </select>
            <button
              type="submit"
              disabled={!canEdit || !selectedConnection}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              Approve & Save Mapping
            </button>
          </form>
          <div className="space-y-2 text-xs">
            {mappings.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <span className="font-mono text-cyan-300">{m.sourcePath}</span>
                <span className="text-slate-400">→ {m.targetEntity}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
