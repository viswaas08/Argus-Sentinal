import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createArgusApp } from '../src/app.js';
import { checkOfflineAgents, createAlertDispatcher } from '../src/services/alertService.js';

function createFakeFirestore() {
  const store = new Map();
  const makeDocRef = (path) => ({
    id: path.split('/').pop(),
    path,
    async get() {
      const val = store.get(path);
      return { exists: val !== undefined, id: path.split('/').pop(), data: () => val };
    },
    async set(data) {
      store.set(path, { ...data });
    },
    async update(patch) {
      const cur = store.get(path) || {};
      store.set(path, { ...cur, ...patch });
    },
    async delete() {
      store.delete(path);
    },
    collection(sub) {
      return makeColRef(`${path}/${sub}`);
    },
  });
  const makeColRef = (prefix) => ({
    doc(id) {
      const docId = id || `auto_${Math.random().toString(36).slice(2, 10)}`;
      return makeDocRef(`${prefix}/${docId}`);
    },
    async add(data) {
      const docId = `auto_${Math.random().toString(36).slice(2, 10)}`;
      store.set(`${prefix}/${docId}`, { ...data });
      return { id: docId };
    },
    async get() {
      const docs = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${prefix}/`) && k.split('/').length === prefix.split('/').length + 1) {
          docs.push({ id: k.split('/').pop(), data: () => v });
        }
      }
      return { docs, size: docs.length };
    },
    where(field, _op, val) {
      return {
        async get() {
          const docs = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${prefix}/`) && k.split('/').length === prefix.split('/').length + 1 && v[field] === val) {
              docs.push({ id: k.split('/').pop(), data: () => v });
            }
          }
          return { docs, size: docs.length };
        },
      };
    },
  });
  let txQueue = Promise.resolve();
  return {
    store,
    collection: (name) => makeColRef(name),
    runTransaction(fn) {
      const next = txQueue.then(() =>
        fn({
          get: (ref) => ref.get(),
          set: (ref, data) => ref.set(data),
          update: (ref, data) => ref.update(data),
        })
      );
      txQueue = next.catch(() => {});
      return next;
    },
  };
}

class FakeTimestamp {
  constructor(ms) {
    this._ms = ms;
  }
  toMillis() {
    return this._ms;
  }
  static now() {
    return new FakeTimestamp(Date.now());
  }
  static fromMillis(ms) {
    return new FakeTimestamp(ms);
  }
}

async function startTestServer() {
  const db = createFakeFirestore();
  await db.collection('organizations').doc('org-1').collection('members').doc('admin-1').set({
    uid: 'admin-1',
    role: 'admin',
    status: 'active',
  });
  await db.collection('organizations').doc('org-1').collection('members').doc('staff-1').set({
    uid: 'staff-1',
    role: 'staff',
    status: 'active',
    assignedAgentIds: ['other-agent'],
  });

  const revokedUids = new Set();
  const auth = {
    async verifyIdToken(tok) {
      if (tok === 'admin-tok') return { uid: 'admin-1' };
      if (tok === 'staff-tok') return { uid: 'staff-1' };
      if (tok.startsWith('agent-tok:')) {
        const [, orgId, agentId] = tok.split(':');
        return { uid: `agent_${orgId}_${agentId}`, agent: true, orgId, agentId };
      }
      throw new Error('bad token');
    },
    async createCustomToken(uid, claims) {
      return JSON.stringify({ uid, claims });
    },
    async revokeRefreshTokens(uid) {
      revokedUids.add(uid);
    },
  };

  const commandCache = new Map();
  const app = createArgusApp({ db, auth, Timestamp: FakeTimestamp, commandCache });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    db,
    revokedUids,
    close: () => new Promise((r) => server.close(r)),
  };
}

test('Phase 2: enrollment code works once, rejects reuse and expired codes, and Telemetry creates deterministic incident', async () => {
  const ctx = await startTestServer();
  try {
    // Staff cannot create enrollment
    const denyRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/enrollments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer staff-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'win-01', environment: 'Production' }),
    });
    assert.equal(denyRes.status, 403);

    // Admin creates enrollment
    const enrRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/enrollments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'win-01', environment: 'Production' }),
    });
    assert.equal(enrRes.status, 201);
    const { code, agentId, enrollmentId } = await enrRes.json();
    assert.ok(code && agentId);

    // First claim succeeds
    const claim1 = await fetch(`${ctx.baseUrl}/api/v1/agents/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, hostname: 'WIN-01', osVersion: 'Windows 11', agentVersion: '1.0.10' }),
    });
    assert.equal(claim1.status, 200);
    const claimBody = await claim1.json();
    assert.equal(claimBody.agentId, agentId);

    // Reuse fails with 409 CODE_ALREADY_USED
    const claim2 = await fetch(`${ctx.baseUrl}/api/v1/agents/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, hostname: 'WIN-01', agentVersion: '1.0.10' }),
    });
    assert.equal(claim2.status, 409);

    // Expired code fails with 410 CODE_EXPIRED
    const enr2Res = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/enrollments`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'win-02', environment: 'Production' }),
    });
    const enr2 = await enr2Res.json();
    await ctx.db
      .collection('organizations')
      .doc('org-1')
      .collection('enrollments')
      .doc(enr2.enrollmentId)
      .update({ expiresAt: FakeTimestamp.fromMillis(Date.now() - 1000) });
    const claimExp = await fetch(`${ctx.baseUrl}/api/v1/agents/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: enr2.code, agentVersion: '1.0.10' }),
    });
    assert.equal(claimExp.status, 410);

    // Agent telemetry creates deterministic incident & admin approves restart -> cached in GET /agent/commands
    const agentTok = `agent-tok:org-1:${agentId}`;
    const telRes = await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        readings: [
          {
            id: 'r-1',
            cpu: 35,
            memory: 48,
            disks: [{ mount: 'C:', usedPercent: 52 }],
            services: [{ name: 'Spooler', state: 'stopped' }],
          },
        ],
      }),
    });
    assert.equal(telRes.status, 200);

    // Find created incident
    let incidentId = null;
    for (const [k, v] of ctx.db.store.entries()) {
      if (k.startsWith('organizations/org-1/incidents/') && v.target === 'Spooler') {
        incidentId = k.split('/').pop();
      }
    }
    assert.ok(incidentId);

    // Admin approves restart
    const appRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/incidents/${incidentId}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, action: 'restart_service', target: 'Spooler' }),
    });
    assert.equal(appRes.status, 201);

    // Agent polls cached commands
    const cmdRes = await fetch(`${ctx.baseUrl}/api/v1/agent/commands`, {
      headers: { Authorization: `Bearer ${agentTok}` },
    });
    assert.equal(cmdRes.status, 200);
    const cmdBody = await cmdRes.json();
    assert.equal(cmdBody.commands.length, 1);
    assert.equal(cmdBody.commands[0].target, 'Spooler');

    // Revoke blocks subsequent agent requests
    const revRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/agents/${agentId}/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok' },
    });
    assert.equal(revRes.status, 200);
    const afterRev = await fetch(`${ctx.baseUrl}/api/v1/agent/commands`, {
      headers: { Authorization: `Bearer ${agentTok}` },
    });
    assert.equal(afterRev.status, 403);
    assert.ok(enrollmentId);
  } finally {
    await ctx.close();
  }
});

test('Phase 4: offline detection after 3 missed heartbeats and alert retry logging', async () => {
  const ctx = await startTestServer();
  try {
    await ctx.db.collection('organizations').doc('org-1').set({ name: 'Org One' });
    await ctx.db.collection('organizations').doc('org-1').collection('agents').doc('ag-stale').set({
      agentId: 'ag-stale',
      status: 'ready',
      lastSeenAt: FakeTimestamp.fromMillis(Date.now() - 200_000),
    });
    await ctx.db.collection('organizations').doc('org-1').collection('settings').doc('alerts').set({
      emails: ['ops@example.com'],
      telegramChatIds: [],
      enabled: true,
    });

    process.env.ALERT_EMAIL_WEBHOOK_URL = 'https://alerts.test/email';
    let attempts = 0;
    const onAlert = createAlertDispatcher({
      db: ctx.db,
      Timestamp: FakeTimestamp,
      maxRetries: 3,
      retryDelayMs: 1,
      fetchImpl: async () => {
        attempts += 1;
        if (attempts < 2) return { ok: false, status: 503 };
        return { ok: true, status: 200 };
      },
    });

    const marked = await checkOfflineAgents({
      db: ctx.db,
      Timestamp: FakeTimestamp,
      onAlert,
      staleAfterMs: 180_000,
    });
    assert.equal(marked, 1);
    assert.equal(attempts, 2);

    const agentSnap = await ctx.db.collection('organizations').doc('org-1').collection('agents').doc('ag-stale').get();
    assert.equal(agentSnap.data().status, 'offline');
  } finally {
    delete process.env.ALERT_EMAIL_WEBHOOK_URL;
    await ctx.close();
  }
});

test('Phase 5: duplicate approval rejected, 30s verification resolves or reopens broken service', async () => {
  const ctx = await startTestServer();
  try {
    await ctx.db.collection('organizations').doc('org-1').collection('agents').doc('ag-5').set({
      agentId: 'ag-5',
      status: 'ready',
      watchedServices: ['Spooler'],
    });
    const agentTok = 'agent-tok:org-1:ag-5';

    // Raise fault
    await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        readings: [{ id: 't1', cpu: 20, memory: 30, services: [{ name: 'Spooler', state: 'stopped' }] }],
      }),
    });

    let incidentId = null;
    for (const [k, v] of ctx.db.store.entries()) {
      if (k.startsWith('organizations/org-1/incidents/') && v.target === 'Spooler') {
        incidentId = k.split('/').pop();
      }
    }
    assert.ok(incidentId);

    // First approval succeeds; duplicate approval returns 409
    const app1 = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/incidents/${incidentId}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'ag-5', action: 'restart_service', target: 'Spooler' }),
    });
    assert.equal(app1.status, 201);
    const { commandId } = await app1.json();

    const app2 = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/incidents/${incidentId}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'ag-5', action: 'restart_service', target: 'Spooler' }),
    });
    assert.equal(app2.status, 409);

    // Agent marks executed -> incident enters verifying
    const execRes = await fetch(`${ctx.baseUrl}/api/v1/agent/commands/${commandId}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'executed' }),
    });
    assert.equal(execRes.status, 200);

    // Telemetry sample 35s later with RUNNING -> incident resolves & verificationResults saved
    const futureIso = new Date(Date.now() + 35_000).toISOString();
    const verRes = await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        readings: [{ id: 't2', at: futureIso, cpu: 15, memory: 28, services: [{ name: 'Spooler', state: 'running' }] }],
      }),
    });
    assert.equal(verRes.status, 200);

    const incSnap = await ctx.db.collection('organizations').doc('org-1').collection('incidents').doc(incidentId).get();
    assert.equal(incSnap.data().status, 'resolved');
    assert.equal(incSnap.data().resolutionType, 'verified_restart');
    const verSnap = await ctx.db.collection('organizations').doc('org-1').collection('verificationResults').doc(commandId).get();
    assert.equal(verSnap.data().outcome, 'verified');
  } finally {
    await ctx.close();
  }
});

test('Acceptance: 20x stop/approve/verify cycle succeeds and broken service stays open', async () => {
  const ctx = await startTestServer();
  try {
    await ctx.db.collection('organizations').doc('org-1').collection('agents').doc('ag-acc').set({
      agentId: 'ag-acc',
      status: 'ready',
      watchedServices: ['ArgusTestSvc'],
    });
    const agentTok = 'agent-tok:org-1:ag-acc';

    let incidentId = null;
    for (let i = 1; i <= 20; i += 1) {
      const stopRes = await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          readings: [{ id: `acc-stop-${i}`, cpu: 12, memory: 25, services: [{ name: 'ArgusTestSvc', state: 'stopped' }] }],
        }),
      });
      assert.equal(stopRes.status, 200);

      if (!incidentId) {
        for (const [k, v] of ctx.db.store.entries()) {
          if (k.startsWith('organizations/org-1/incidents/') && v.target === 'ArgusTestSvc') {
            incidentId = k.split('/').pop();
          }
        }
        assert.ok(incidentId);
      }

      const appRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/incidents/${incidentId}/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: 'ag-acc', action: 'restart_service', target: 'ArgusTestSvc' }),
      });
      assert.equal(appRes.status, 201);
      const { commandId } = await appRes.json();

      await fetch(`${ctx.baseUrl}/api/v1/agent/commands/${commandId}/status`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'executed' }),
      });

      const verRes = await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          readings: [
            {
              id: `acc-ver-${i}`,
              at: new Date(Date.now() + 35_000).toISOString(),
              cpu: 10,
              memory: 24,
              services: [{ name: 'ArgusTestSvc', state: 'running' }],
            },
          ],
        }),
      });
      assert.equal(verRes.status, 200);
      const incSnap = await ctx.db.collection('organizations').doc('org-1').collection('incidents').doc(incidentId).get();
      assert.equal(incSnap.data().status, 'resolved');
    }

    // Broken service (stays stopped during verification) must return to open, never resolve
    await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        readings: [{ id: 'acc-fail-stop', cpu: 12, memory: 25, services: [{ name: 'ArgusTestSvc', state: 'stopped' }] }],
      }),
    });
    const appFail = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/incidents/${incidentId}/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'ag-acc', action: 'restart_service', target: 'ArgusTestSvc' }),
    });
    const { commandId: failCmdId } = await appFail.json();
    await fetch(`${ctx.baseUrl}/api/v1/agent/commands/${failCmdId}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'executed' }),
    });
    await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        readings: [
          {
            id: 'acc-fail-still-stopped',
            at: new Date(Date.now() + 35_000).toISOString(),
            cpu: 12,
            memory: 25,
            services: [{ name: 'ArgusTestSvc', state: 'stopped' }],
          },
        ],
      }),
    });
    const failIncSnap = await ctx.db.collection('organizations').doc('org-1').collection('incidents').doc(incidentId).get();
    assert.equal(failIncSnap.data().status, 'open');
  } finally {
    await ctx.close();
  }
});

test('Argus 2.0: inventory, 2h telemetry summary, local incident sync, diagnostics, fleet, and monitoring profiles', async () => {
  const ctx = await startTestServer();
  try {
    await ctx.db.collection('organizations').doc('org-1').collection('agents').doc('ag-20').set({
      agentId: 'ag-20',
      name: 'win-prod-01',
      status: 'ready',
      watchedServices: ['Spooler'],
    });
    const agentTok = 'agent-tok:org-1:ag-20';

    const invRes = await fetch(`${ctx.baseUrl}/api/v1/agent/inventory`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostname: 'win-prod-01',
        osName: 'Windows',
        osVersion: '11',
        arch: 'x86_64',
        cpuCores: 8,
        totalMemoryBytes: 17179869184,
        uptimeSecs: 3600,
      }),
    });
    assert.equal(invRes.status, 200);

    const sumRes = await fetch(`${ctx.baseUrl}/api/v1/agent/telemetry-summary`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avgCpu: 22.5,
        avgMemory: 45.2,
        disks: [{ mount: 'C:', usedPercent: 55 }],
        topProcesses: [{ name: 'argus-agent.exe', cpu_percent: 0.3 }],
      }),
    });
    assert.equal(sumRes.status, 200);

    const incSyncRes = await fetch(`${ctx.baseUrl}/api/v1/agent/incidents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            event_id: 'ev-local-1',
            kind: 'incident',
            payload_json: JSON.stringify({
              incident_type: 'cpu_exhaustion',
              target: 'host',
              severity: 'P1',
              evidence_json: '{"cpuPercent":98.5}',
            }),
          },
        ],
      }),
    });
    assert.equal(incSyncRes.status, 200);
    assert.equal((await incSyncRes.json()).ingested, 1);

    const diagRes = await fetch(`${ctx.baseUrl}/api/v1/agent/diagnostics`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: 'High CPU spike bundle', logs: [{ level: 'WARN', msg: 'CPU > 98%' }] }),
    });
    assert.equal(diagRes.status, 201);

    const fleetRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/fleet`, {
      headers: { Authorization: 'Bearer admin-tok' },
    });
    assert.equal(fleetRes.status, 200);
    assert.equal((await fleetRes.json()).total, 1);

    const profRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/monitoring-profiles/default`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Production Hybrid 2h',
        samplingIntervalSecs: 15,
        heartbeatIntervalSecs: 120,
        telemetrySyncIntervalSecs: 7200,
      }),
    });
    assert.equal(profRes.status, 200);

    // Device rename, re-enroll, and concurrent claim safety (exactly one succeeds)
    const patchRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/agents/ag-20`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'win-prod-renamed', environment: 'Production' }),
    });
    assert.equal(patchRes.status, 200);

    const reRes = await fetch(`${ctx.baseUrl}/api/v1/orgs/org-1/agents/ag-20/re-enroll`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok' },
    });
    assert.equal(reRes.status, 201);
    const reBody = await reRes.json();
    const [c1, c2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/v1/agents/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: reBody.code, hostname: 'win-1', osVersion: 'Windows 11', agentVersion: '1.0.10' }),
      }),
      fetch(`${ctx.baseUrl}/api/v1/agents/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: reBody.code, hostname: 'win-2', osVersion: 'Windows 11', agentVersion: '1.0.10' }),
      }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
  } finally {
    await ctx.close();
  }
});
