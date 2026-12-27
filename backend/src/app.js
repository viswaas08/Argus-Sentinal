import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

const BASE_URL = (process.env.ADAPTION_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1').replace(/\/+$/, '');
const MODEL = process.env.ADAPTION_MODEL || 'gemma-4-26b-a4b-it';
const MIN_AGENT_VERSION = process.env.MIN_AGENT_VERSION || '1.0.0';

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export function deterministicIncidentId(agentId, type, target) {
  const raw = `${agentId}::${type}::${target}`.toLowerCase();
  return `inc_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20)}`;
}

function deterministicAutoNote(type, target, evidence) {
  const rules = {
    app_not_responding: {
      summary: `Application '${target}' stopped pumping Windows UI messages (Not Responding).`,
      rootCause: 'Main UI thread blocked on synchronous I/O, deadlock, or resource starvation.',
      recommendedAction: 'Inspect process CPU/memory & threads, capture a diagnostic bundle, or restart the application/service if hung beyond 60s.',
    },
    high_cpu_process: {
      summary: `Process '${target}' sustained high CPU utilization.`,
      rootCause: 'Runaway compute loop, thread contention, or unthrottled background job.',
      recommendedAction: 'Review process threads and recent workload spikes; throttle or restart the associated service if saturation persists.',
    },
    high_memory_process: {
      summary: `Process '${target}' consumed excessive physical memory.`,
      rootCause: 'Unbounded cache growth, large in-memory buffer, or memory leak.',
      recommendedAction: 'Monitor RSS growth trend and schedule a controlled service restart during maintenance if memory keeps climbing.',
    },
    service_stopped: {
      summary: `Watched service '${target}' transitioned to a stopped/inactive state.`,
      rootCause: 'Service crash, dependency failure, or manual/external stop event.',
      recommendedAction: 'Review Windows Event Log / service dependencies and approve a verified service restart in Incidents.',
    },
    disk_full: {
      summary: `Disk volume '${target}' exceeded 90% capacity.`,
      rootCause: 'Log accumulation, temporary files, or unrotated data.',
      recommendedAction: 'Inspect large directories/logs on the volume and clear stale artifacts.',
    },
  };
  const fallback = {
    summary: `Incident '${type}' detected on '${target}'.`,
    rootCause: `Threshold or health check violation observed (${String(evidence || '').slice(0, 180)}).`,
    recommendedAction: 'Inspect machine telemetry, recent logs, and service status before approving any recovery action.',
  };
  return rules[type] || fallback;
}

async function generateAutoIncidentNote(aiFetch, type, target, evidence) {
  const base = deterministicAutoNote(type, target, evidence);
  const apiKey = (process.env.ADAPTION_API_KEY || '').trim();
  if (!apiKey) {
    return { ...base, provider: 'deterministic', generatedAt: new Date().toISOString() };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await aiFetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 220,
        messages: [
          {
            role: 'system',
            content:
              'You are Argus Sentinel AI. Advisory only. Reply with 2 concise sentences: likely root cause and safe next step. Never suggest raw shell commands.',
          },
          {
            role: 'user',
            content: `Type: ${type}\nTarget: ${target}\nEvidence: ${String(evidence || '').slice(0, 400)}`,
          },
        ],
      }),
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (text) {
        return {
          summary: text,
          rootCause: base.rootCause,
          recommendedAction: base.recommendedAction,
          provider: MODEL,
          generatedAt: new Date().toISOString(),
        };
      }
    }
  } catch {
    // Fall back cleanly to deterministic advisory note
  }
  return { ...base, provider: 'deterministic', generatedAt: new Date().toISOString() };
}

export function createArgusApp({
  db,
  auth,
  Timestamp,
  aiFetch = globalThis.fetch,
  commandCache = new Map(),
  onAlert = async () => {},
} = {}) {
  const app = express();
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'https://argus-sentinal.web.app,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(cors({ origin: allowedOrigins }));
  app.use(express.json({ limit: '128kb' }));
  app.use(
    rateLimit({
      windowMs: 60_000,
      max: 240,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  app.use((req, res, next) => {
    req.correlationId = req.headers['x-correlation-id'] || crypto.randomUUID();
    res.setHeader('x-correlation-id', req.correlationId);
    next();
  });

  function sendError(req, res, status, code, message) {
    return res.status(status).json({
      error: {
        code,
        message,
        correlationId: req.correlationId,
      },
    });
  }

  async function writeAudit(orgId, { actorType, actorId, action, targetId, details = {} }) {
    await db.collection('organizations').doc(orgId).collection('audit_logs').add({
      orgId,
      actorType,
      actorId,
      action,
      targetId,
      details,
      at: Timestamp.now(),
    });
  }

  async function requireUser(req, res, next) {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) {
      return sendError(req, res, 401, 'UNAUTHORIZED', 'Missing Bearer Firebase ID token.');
    }
    try {
      const decoded = await auth.verifyIdToken(header.slice(7).trim(), true);
      if (decoded.agent === true) {
        return sendError(req, res, 403, 'FORBIDDEN', 'Machine tokens cannot call user endpoints.');
      }
      req.user = decoded;
      return next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[requireUser] verifyIdToken failed:', msg);
      if (msg.includes('default credentials') || msg.includes('credential') || msg.includes('metadata')) {
        return sendError(
          req,
          res,
          503,
          'BACKEND_NOT_CONFIGURED',
          'Backend is missing FIREBASE_SERVICE_ACCOUNT_JSON credentials on Render.'
        );
      }
      return sendError(req, res, 401, 'INVALID_TOKEN', 'Invalid or revoked Firebase ID token.');
    }
  }

  async function requireOrgMember(req, res, next) {
    const orgId = req.params.org;
    if (!orgId) return sendError(req, res, 400, 'BAD_REQUEST', 'Organization ID is required.');
    const snap = await db.collection('organizations').doc(orgId).collection('members').doc(req.user.uid).get();
    if (!snap.exists || snap.data()?.status !== 'active') {
      return sendError(req, res, 403, 'FORBIDDEN', 'Active organization membership required.');
    }
    req.member = snap.data();
    req.orgId = orgId;
    return next();
  }

  function requireRoles(allowedRoles) {
    return (req, res, next) => {
      if (!allowedRoles.includes(req.member?.role)) {
        return sendError(req, res, 403, 'FORBIDDEN', `Role '${req.member?.role}' cannot perform this action.`);
      }
      return next();
    };
  }

  async function requireAgent(req, res, next) {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) {
      return sendError(req, res, 401, 'UNAUTHORIZED', 'Missing agent Bearer ID token.');
    }
    const rawToken = header.slice(7).trim();
    if (rawToken.startsWith('agm_')) {
      try {
        const rest = rawToken.slice(4);
        const parts = rest.split('.');
        if (parts.length !== 3) {
          return sendError(req, res, 401, 'INVALID_AGENT_TOKEN', 'Malformed machine token.');
        }
        const orgId = Buffer.from(parts[0], 'base64url').toString('utf8');
        const agentId = parts[1];
        if (!orgId || !agentId) {
          return sendError(req, res, 401, 'INVALID_AGENT_TOKEN', 'Invalid machine token.');
        }
        const agentRef = db.collection('organizations').doc(orgId).collection('agents').doc(agentId);
        const agentSnap = await agentRef.get();
        if (!agentSnap.exists || agentSnap.data()?.status === 'revoked') {
          return sendError(req, res, 403, 'AGENT_REVOKED', 'This machine has been revoked by an administrator.');
        }
        const expectedHash = String(agentSnap.data()?.agentTokenHash || '');
        const actualHash = sha256Hex(rawToken);
        if (
          !expectedHash ||
          expectedHash.length !== actualHash.length ||
          !crypto.timingSafeEqual(Buffer.from(expectedHash), Buffer.from(actualHash))
        ) {
          return sendError(req, res, 401, 'INVALID_AGENT_TOKEN', 'Invalid or revoked machine token.');
        }
        req.agent = {
          uid: `agent_${orgId}_${agentId}`,
          orgId,
          agentId,
          doc: agentSnap.data(),
          ref: agentRef,
        };
        return next();
      } catch {
        return sendError(req, res, 401, 'INVALID_AGENT_TOKEN', 'Invalid or revoked machine token.');
      }
    }
    try {
      const decoded = await auth.verifyIdToken(rawToken, true);
      if (decoded.agent !== true || !decoded.orgId || !decoded.agentId) {
        return sendError(req, res, 403, 'FORBIDDEN', 'Valid agent claims required.');
      }
      const agentRef = db.collection('organizations').doc(decoded.orgId).collection('agents').doc(decoded.agentId);
      const agentSnap = await agentRef.get();
      if (!agentSnap.exists || agentSnap.data()?.status === 'revoked') {
        return sendError(req, res, 403, 'AGENT_REVOKED', 'This machine has been revoked by an administrator.');
      }
      req.agent = {
        uid: decoded.uid,
        orgId: decoded.orgId,
        agentId: decoded.agentId,
        doc: agentSnap.data(),
        ref: agentRef,
      };
      return next();
    } catch {
      return sendError(req, res, 401, 'INVALID_AGENT_TOKEN', 'Invalid or revoked machine token.');
    }
  }

  function validateBody(schema) {
    return (req, res, next) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(req, res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid request body.');
      }
      req.validBody = parsed.data;
      return next();
    };
  }

  // Public health check (liveness only)
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/api/v1/health', (_req, res) => {
    res.json({ ok: true });
  });

  // 1. Create machine + single-use enrollment code (owner, admin)
  const createEnrollmentSchema = z.object({
    name: z.string().min(1).max(80),
    environment: z.string().min(1).max(40).default('Production'),
  });

  app.post(
    '/api/v1/orgs/:org/enrollments',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(createEnrollmentSchema),
    async (req, res) => {
      const { name, environment } = req.validBody;
      const orgId = req.orgId;
      const agentId = `agent_${crypto.randomBytes(6).toString('hex')}`;
      const enrollmentId = `enr_${crypto.randomBytes(8).toString('hex')}`;
      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = sha256Hex(rawToken);
      const expiresAtMs = Date.now() + 10 * 60_000;
      const expiresAt = Timestamp.fromMillis(expiresAtMs);

      await db.collection('organizations').doc(orgId).collection('agents').doc(agentId).set({
        agentId,
        orgId,
        name: name.trim(),
        environment,
        hostname: '',
        osVersion: '',
        agentVersion: '',
        status: 'pending',
        watchedServices: [],
        configVersion: 1,
        createdAt: Timestamp.now(),
      });

      await db.collection('organizations').doc(orgId).collection('enrollments').doc(enrollmentId).set({
        enrollmentId,
        orgId,
        agentId,
        tokenHash,
        status: 'pending',
        expiresAt,
        createdByUid: req.user.uid,
        createdAt: Timestamp.now(),
      });

      await writeAudit(orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'enrollment.created',
        targetId: agentId,
        details: { enrollmentId, name, environment },
      });

      const code = Buffer.from(
        JSON.stringify({ v: 1, orgId, enrollmentId, token: rawToken }),
        'utf8'
      ).toString('base64url');

      return res.status(201).json({
        enrollmentId,
        agentId,
        code,
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
    }
  );

  // 2. Claim single-use enrollment code in a Firestore transaction
  const claimSchema = z.object({
    code: z.string().min(10).max(2048),
    hostname: z.string().min(1).max(120).optional(),
    osVersion: z.string().min(1).max(120).optional(),
    agentVersion: z.string().min(1).max(40).optional(),
  });

  app.post('/api/v1/agents/claim', validateBody(claimSchema), async (req, res) => {
    let payload;
    try {
      payload = JSON.parse(Buffer.from(req.validBody.code.trim(), 'base64url').toString('utf8'));
    } catch {
      return sendError(req, res, 400, 'INVALID_CODE', 'The enrollment code is malformed. Ask an admin for a new code.');
    }

    const { v, orgId, enrollmentId, token } = payload || {};
    if (v !== 1 || !orgId || !enrollmentId || !token) {
      return sendError(req, res, 400, 'INVALID_CODE', 'The enrollment code is missing required fields.');
    }

    if (req.validBody.agentVersion && compareSemver(req.validBody.agentVersion, MIN_AGENT_VERSION) < 0) {
      return sendError(
        req,
        res,
        426,
        'UNSUPPORTED_AGENT_VERSION',
        `Agent version ${req.validBody.agentVersion} is below minimum ${MIN_AGENT_VERSION}. Update Connection Center.`
      );
    }

    const enrollmentRef = db.collection('organizations').doc(orgId).collection('enrollments').doc(enrollmentId);
    const tokenHash = sha256Hex(token);

    let claimedAgentId;
    try {
      claimedAgentId = await db.runTransaction(async (tx) => {
        const enrSnap = await tx.get(enrollmentRef);
        if (!enrSnap.exists) {
          throw new Error('CODE_NOT_FOUND');
        }
        const enr = enrSnap.data();
        if (enr.status !== 'pending') {
          throw new Error('CODE_ALREADY_USED');
        }
        const expMs = typeof enr.expiresAt?.toMillis === 'function'
          ? enr.expiresAt.toMillis()
          : Date.parse(String(enr.expiresAt || ''));
        if (!Number.isFinite(expMs) || expMs <= Date.now()) {
          throw new Error('CODE_EXPIRED');
        }
        if (enr.tokenHash !== tokenHash) {
          throw new Error('CODE_MISMATCH');
        }

        const agentRef = db.collection('organizations').doc(orgId).collection('agents').doc(enr.agentId);
        const agentSnap = await tx.get(agentRef);
        if (agentSnap.exists && agentSnap.data()?.status === 'revoked') {
          throw new Error('MACHINE_REVOKED');
        }
        if (agentSnap.exists && agentSnap.data()?.boundUid) {
          throw new Error('ALREADY_ENROLLED');
        }

        const boundUid = `agent_${orgId}_${enr.agentId}`;
        tx.update(enrollmentRef, {
          status: 'claimed',
          claimedAt: Timestamp.now(),
          claimedByUid: boundUid,
        });
        tx.update(agentRef, {
          status: 'ready',
          boundUid,
          hostname: req.validBody.hostname || agentSnap.data()?.hostname || '',
          osVersion: req.validBody.osVersion || agentSnap.data()?.osVersion || '',
          agentVersion: req.validBody.agentVersion || '1.0.10',
          lastSeenAt: Timestamp.now(),
        });
        return enr.agentId;
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'CLAIM_FAILED';
      const messages = {
        CODE_NOT_FOUND: [404, 'Enrollment code not found.'],
        CODE_ALREADY_USED: [409, 'This enrollment code was already used. Generate a new code in Add machine.'],
        CODE_EXPIRED: [410, 'This enrollment code expired (10-minute limit). Generate a fresh code.'],
        CODE_MISMATCH: [403, 'Invalid enrollment code token.'],
        MACHINE_REVOKED: [403, 'This machine has been revoked.'],
        ALREADY_ENROLLED: [409, 'This machine is already enrolled.'],
      };
      const [status, msg] = messages[code] || [400, 'Unable to claim enrollment code.'];
      return sendError(req, res, status, code, msg);
    }

    const boundUid = `agent_${orgId}_${claimedAgentId}`;
    const customToken = await auth.createCustomToken(boundUid, {
      agent: true,
      orgId,
      agentId: claimedAgentId,
    });
    const agentToken = `agm_${Buffer.from(orgId, 'utf8').toString('base64url')}.${claimedAgentId}.${crypto
      .randomBytes(24)
      .toString('hex')}`;
    await db
      .collection('organizations')
      .doc(orgId)
      .collection('agents')
      .doc(claimedAgentId)
      .update({ agentTokenHash: sha256Hex(agentToken) });

    await writeAudit(orgId, {
      actorType: 'agent',
      actorId: claimedAgentId,
      action: 'agent.enrolled',
      targetId: claimedAgentId,
      details: { enrollmentId, hostname: req.validBody.hostname || '' },
    });

    return res.json({ customToken, agentToken, orgId, agentId: claimedAgentId });
  });

  // 3. Agent heartbeat
  const heartbeatSchema = z.object({
    hostname: z.string().max(120).optional(),
    osVersion: z.string().max(120).optional(),
    agentVersion: z.string().max(40),
  });

  app.post('/api/v1/agent/heartbeat', requireAgent, validateBody(heartbeatSchema), async (req, res) => {
    if (compareSemver(req.validBody.agentVersion, MIN_AGENT_VERSION) < 0) {
      return sendError(req, res, 426, 'UNSUPPORTED_AGENT_VERSION', `Agent ${req.validBody.agentVersion} unsupported.`);
    }
    await req.agent.ref.update({
      lastSeenAt: Timestamp.now(),
      status: 'ready',
      hostname: req.validBody.hostname || req.agent.doc.hostname || '',
      osVersion: req.validBody.osVersion || req.agent.doc.osVersion || '',
      agentVersion: req.validBody.agentVersion,
    });
    const offlineIncId = deterministicIncidentId(req.agent.agentId, 'machine_offline', req.agent.agentId);
    const offlineIncRef = db.collection('organizations').doc(req.agent.orgId).collection('incidents').doc(offlineIncId);
    const offlineSnap = await offlineIncRef.get();
    if (offlineSnap.exists && offlineSnap.data()?.status !== 'resolved') {
      await offlineIncRef.update({
        status: 'resolved',
        resolutionType: 'self-recovered',
        resolvedAt: Timestamp.now(),
        lastSeenAt: Timestamp.now(),
      });
      await onAlert({
        orgId: req.agent.orgId,
        agentId: req.agent.agentId,
        incidentId: offlineIncId,
        event: 'resolved',
        target: req.agent.agentId,
      });
    }
    return res.json({ ok: true, configVersion: req.agent.doc.configVersion || 1 });
  });

  // 4. Agent watched services
  const servicesSchema = z.object({
    services: z.array(z.string().min(1).max(120)).max(50),
  });

  app.put('/api/v1/agent/services', requireAgent, validateBody(servicesSchema), async (req, res) => {
    const nextVersion = (req.agent.doc.configVersion || 1) + 1;
    await req.agent.ref.update({
      watchedServices: req.validBody.services,
      configVersion: nextVersion,
    });
    await writeAudit(req.agent.orgId, {
      actorType: 'agent',
      actorId: req.agent.agentId,
      action: 'agent.services_updated',
      targetId: req.agent.agentId,
      details: { count: req.validBody.services.length },
    });
    return res.json({ ok: true, configVersion: nextVersion });
  });

  // 5. Agent telemetry ingestion -> deterministic incident creation & self-recovery (Bug 5 fix)
  const telemetryBatchSchema = z.object({
    readings: z
      .array(
        z.object({
          id: z.string().min(1).max(80),
          at: z.string().optional(),
          cpu: z.number().min(0).max(100),
          memory: z.number().min(0).max(100),
          disks: z
            .array(
              z.object({
                mount: z.string().min(1).max(40),
                usedPercent: z.number().min(0).max(100),
              })
            )
            .default([]),
          services: z
            .array(
              z.object({
                name: z.string().min(1).max(120),
                state: z.string().min(1).max(40),
              })
            )
            .default([]),
          topProcesses: z.array(z.record(z.any())).max(30).default([]),
          hungApps: z.array(z.record(z.any())).max(30).default([]),
        })
      )
      .min(1)
      .max(25),
  });

  app.post('/api/v1/agent/telemetry', requireAgent, validateBody(telemetryBatchSchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    const expireAt = Timestamp.fromMillis(Date.now() + 7 * 86400 * 1000);
    const incidentsCol = db.collection('organizations').doc(orgId).collection('incidents');
    const metricsCol = db.collection('organizations').doc(orgId).collection('metrics');

    for (const r of req.validBody.readings) {
      await metricsCol.doc(r.id).set({
        agentId,
        at: Timestamp.now(),
        cpu: r.cpu,
        memory: r.memory,
        disks: r.disks,
        services: r.services,
        topProcesses: r.topProcesses || [],
        hungApps: r.hungApps || [],
        expireAt,
      });

      // Evaluate watched services -> service_stopped
      for (const svc of r.services) {
        const incId = deterministicIncidentId(agentId, 'service_stopped', svc.name);
        const incRef = incidentsCol.doc(incId);
        const existing = await incRef.get();
        const isStopped = ['stopped', 'failed', 'inactive'].includes(svc.state.toLowerCase());
        if (isStopped) {
          if (!existing.exists || existing.data()?.status === 'resolved') {
            await incRef.set({
              agentId,
              type: 'service_stopped',
              target: svc.name,
              status: 'open',
              severity: 'critical',
              openedAt: Timestamp.now(),
              lastSeenAt: Timestamp.now(),
              evidence: [`Service ${svc.name} reported state '${svc.state}'`],
            });
            await onAlert({ orgId, agentId, incidentId: incId, event: 'opened', target: svc.name });
          } else {
            await incRef.update({ lastSeenAt: Timestamp.now() });
          }
        } else if (existing.exists && existing.data()?.status === 'verifying') {
          const cur = existing.data();
          const readingMs = r.at ? Date.parse(r.at) || Date.now() : Date.now();
          const startedMs =
            typeof cur.verifyingStartedAt?.toMillis === 'function'
              ? cur.verifyingStartedAt.toMillis()
              : Date.now();
          if (readingMs - startedMs >= 30_000) {
            const cmdId = cur.activeCommandId || `ver_${Date.now()}`;
            await db
              .collection('organizations')
              .doc(orgId)
              .collection('verificationResults')
              .doc(cmdId)
              .set({
                commandId: cmdId,
                incidentId: incId,
                outcome: 'verified',
                samples: [svc],
                checkedAt: Timestamp.now(),
              });
            await incRef.update({
              status: 'resolved',
              resolutionType: 'verified_restart',
              resolvedAt: Timestamp.now(),
              lastSeenAt: Timestamp.now(),
            });
            await onAlert({ orgId, agentId, incidentId: incId, event: 'resolved', target: svc.name });
          } else {
            await incRef.update({ lastSeenAt: Timestamp.now() });
          }
        } else if (existing.exists && existing.data()?.status !== 'resolved') {
          await incRef.update({
            status: 'resolved',
            resolutionType: 'self-recovered',
            resolvedAt: Timestamp.now(),
            lastSeenAt: Timestamp.now(),
          });
          await onAlert({ orgId, agentId, incidentId: incId, event: 'resolved', target: svc.name });
        }
        if (isStopped && existing.exists && existing.data()?.status === 'verifying') {
          const cmdId = existing.data()?.activeCommandId || `ver_${Date.now()}`;
          await db
            .collection('organizations')
            .doc(orgId)
            .collection('verificationResults')
            .doc(cmdId)
            .set({
              commandId: cmdId,
              incidentId: incId,
              outcome: 'failed',
              samples: [svc],
              checkedAt: Timestamp.now(),
            });
          await incRef.update({
            status: 'open',
            lastFailureReason: 'Service stopped again during 30s post-restart verification',
            lastSeenAt: Timestamp.now(),
          });
          await onAlert({ orgId, agentId, incidentId: incId, event: 'recovery_failed', target: svc.name });
        }
      }

      // Evaluate disk thresholds (>=90% open, <85% self-recovered)
      for (const d of r.disks) {
        const incId = deterministicIncidentId(agentId, 'disk_full', d.mount);
        const incRef = incidentsCol.doc(incId);
        const existing = await incRef.get();
        if (d.usedPercent >= 90) {
          if (!existing.exists || existing.data()?.status === 'resolved') {
            await incRef.set({
              agentId,
              type: 'disk_full',
              target: d.mount,
              status: 'open',
              severity: 'high',
              openedAt: Timestamp.now(),
              lastSeenAt: Timestamp.now(),
              evidence: [`Disk ${d.mount} at ${d.usedPercent}%`],
            });
            await onAlert({ orgId, agentId, incidentId: incId, event: 'opened', target: d.mount });
          } else {
            await incRef.update({ lastSeenAt: Timestamp.now() });
          }
        } else if (d.usedPercent < 85 && existing.exists && existing.data()?.status !== 'resolved') {
          await incRef.update({
            status: 'resolved',
            resolutionType: 'self-recovered',
            resolvedAt: Timestamp.now(),
            lastSeenAt: Timestamp.now(),
          });
        }
      }
    }

    const latestReading = req.validBody.readings[req.validBody.readings.length - 1];
    await req.agent.ref.update({
      lastSeenAt: Timestamp.now(),
      status: 'ready',
      latestTelemetry: {
        at: Timestamp.now(),
        cpu: latestReading.cpu,
        memory: latestReading.memory,
        disks: latestReading.disks || [],
        topProcesses: latestReading.topProcesses || [],
        hungApps: latestReading.hungApps || [],
      },
    });
    return res.json({ ok: true, accepted: req.validBody.readings.length });
  });

  // 6. Agent command polling (served from listener-backed cache — zero Firestore reads per poll!)
  app.get('/api/v1/agent/commands', requireAgent, (req, res) => {
    const cacheKey = `${req.agent.orgId}:${req.agent.agentId}`;
    const list = commandCache.get(cacheKey) || [];
    return res.json({ commands: list });
  });

  // 7. Agent command execution status
  const cmdStatusSchema = z.object({
    status: z.enum(['executing', 'executed', 'failed', 'rejected']),
    result: z.record(z.unknown()).optional(),
    reason: z.string().max(400).optional(),
  });

  app.post('/api/v1/agent/commands/:id/status', requireAgent, validateBody(cmdStatusSchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    const cmdRef = db.collection('organizations').doc(orgId).collection('remote_commands').doc(req.params.id);
    const snap = await cmdRef.get();
    if (!snap.exists || snap.data()?.agentId !== agentId) {
      return sendError(req, res, 404, 'COMMAND_NOT_FOUND', 'Command not found for this machine.');
    }
    const cmd = snap.data();
    const nextStatus = req.validBody.status;
    await cmdRef.update({
      status: nextStatus,
      result: req.validBody.result || {},
      updatedAt: Timestamp.now(),
    });

    const incRef = db.collection('organizations').doc(orgId).collection('incidents').doc(cmd.incidentId);
    if (nextStatus === 'executing') {
      await incRef.update({ status: 'executing' });
    } else if (nextStatus === 'executed') {
      await incRef.update({
        status: 'verifying',
        verifyingStartedAt: Timestamp.now(),
        activeCommandId: req.params.id,
      });
    } else {
      await incRef.update({
        status: 'open',
        lastFailureReason: req.validBody.reason || `Command ${nextStatus}`,
      });
      await onAlert({ orgId, agentId, incidentId: cmd.incidentId, event: 'recovery_failed', target: cmd.target });
    }

    await writeAudit(orgId, {
      actorType: 'agent',
      actorId: agentId,
      action: `command.${nextStatus}`,
      targetId: req.params.id,
      details: { incidentId: cmd.incidentId, reason: req.validBody.reason || null },
    });
    return res.json({ ok: true });
  });

  // 8. Acknowledge or comment on incident
  const ackSchema = z.object({
    comment: z.string().max(500).optional(),
  });

  app.post(
    '/api/v1/orgs/:org/incidents/:id/ack',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin', 'manager', 'operator', 'staff']),
    validateBody(ackSchema),
    async (req, res) => {
      const incRef = db.collection('organizations').doc(req.orgId).collection('incidents').doc(req.params.id);
      const snap = await incRef.get();
      if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Incident not found.');
      const inc = snap.data();
      if (
        req.member.role === 'staff' &&
        !(Array.isArray(req.member.assignedAgentIds) && req.member.assignedAgentIds.includes(inc.agentId))
      ) {
        return sendError(req, res, 403, 'FORBIDDEN', 'Staff can only acknowledge incidents on assigned machines.');
      }
      await incRef.update({
        status: inc.status === 'open' ? 'acknowledged' : inc.status,
        acknowledgedBy: req.user.uid,
        lastComment: req.validBody.comment || inc.lastComment || null,
      });
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'incident.acknowledged',
        targetId: req.params.id,
        details: { comment: req.validBody.comment || null },
      });
      return res.json({ ok: true });
    }
  );

  // 9. Approve service restart (owner, admin, manager)
  const approveSchema = z.object({
    agentId: z.string().min(1),
    action: z.enum(['restart_service']),
    target: z.string().min(1).max(120),
  });

  app.post(
    '/api/v1/orgs/:org/incidents/:id/approve',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin', 'manager']),
    validateBody(approveSchema),
    async (req, res) => {
      const orgId = req.orgId;
      const incRef = db.collection('organizations').doc(orgId).collection('incidents').doc(req.params.id);
      const agentRef = db.collection('organizations').doc(orgId).collection('agents').doc(req.validBody.agentId);

      let commandId;
      try {
        commandId = await db.runTransaction(async (tx) => {
          const incSnap = await tx.get(incRef);
          if (!incSnap.exists) throw new Error('INCIDENT_NOT_FOUND');
          const inc = incSnap.data();
          if (inc.status === 'resolved') throw new Error('INCIDENT_RESOLVED');
          if (inc.agentId !== req.validBody.agentId || inc.target !== req.validBody.target) {
            throw new Error('TARGET_MISMATCH');
          }
          if (['approved', 'executing', 'verifying'].includes(inc.status)) {
            throw new Error('COMMAND_ALREADY_ACTIVE');
          }
          const agentSnap = await tx.get(agentRef);
          if (!agentSnap.exists || agentSnap.data()?.status === 'offline' || agentSnap.data()?.status === 'revoked') {
            throw new Error('MACHINE_UNAVAILABLE');
          }

          const newCmdId = `cmd_${crypto.randomBytes(8).toString('hex')}`;
          const cmdRef = db.collection('organizations').doc(orgId).collection('remote_commands').doc(newCmdId);
          tx.set(cmdRef, {
            commandId: newCmdId,
            incidentId: req.params.id,
            agentId: req.validBody.agentId,
            action: req.validBody.action,
            target: req.validBody.target,
            status: 'approved',
            approvedByUid: req.user.uid,
            expiresAt: Timestamp.fromMillis(Date.now() + 5 * 60_000),
            createdAt: Timestamp.now(),
          });
          tx.update(incRef, { status: 'approved', activeCommandId: newCmdId });
          return newCmdId;
        });
      } catch (err) {
        const code = err instanceof Error ? err.message : 'APPROVE_FAILED';
        const statusMap = {
          INCIDENT_NOT_FOUND: 404,
          INCIDENT_RESOLVED: 409,
          TARGET_MISMATCH: 400,
          COMMAND_ALREADY_ACTIVE: 409,
          MACHINE_UNAVAILABLE: 409,
        };
        return sendError(req, res, statusMap[code] || 400, code, `Cannot approve restart: ${code}`);
      }

      // Update listener-backed command cache immediately
      const cacheKey = `${orgId}:${req.validBody.agentId}`;
      const cur = commandCache.get(cacheKey) || [];
      commandCache.set(cacheKey, [
        ...cur,
        {
          commandId,
          incidentId: req.params.id,
          agentId: req.validBody.agentId,
          action: req.validBody.action,
          target: req.validBody.target,
          status: 'approved',
          approvedByUid: req.user.uid,
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        },
      ]);

      await writeAudit(orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'recovery.approved',
        targetId: commandId,
        details: { incidentId: req.params.id, agentId: req.validBody.agentId, target: req.validBody.target },
      });

      return res.status(201).json({ ok: true, commandId });
    }
  );

  // 10. Revoke machine (owner, admin)
  app.post(
    '/api/v1/orgs/:org/agents/:id/revoke',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    async (req, res) => {
      const agentRef = db.collection('organizations').doc(req.orgId).collection('agents').doc(req.params.id);
      const snap = await agentRef.get();
      if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Machine not found.');
      const boundUid = snap.data()?.boundUid;
      await agentRef.update({ status: 'revoked', revokedAt: Timestamp.now() });
      if (boundUid && typeof auth.revokeRefreshTokens === 'function') {
        await auth.revokeRefreshTokens(boundUid).catch(() => undefined);
      }
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'agent.revoked',
        targetId: req.params.id,
      });
      return res.json({ ok: true });
    }
  );

  // 11. Authenticated AI explanation (members only; advisory only)
  app.post(
    '/api/v1/orgs/:org/incidents/:id/explain',
    requireUser,
    requireOrgMember,
    async (req, res) => {
      const apiKey = (process.env.ADAPTION_API_KEY || '').trim();
      if (!apiKey) {
        return sendError(req, res, 503, 'AI_UNAVAILABLE', 'ADAPTION_API_KEY is not configured.');
      }
      const incSnap = await db.collection('organizations').doc(req.orgId).collection('incidents').doc(req.params.id).get();
      if (!incSnap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Incident not found.');
      const inc = incSnap.data();

      try {
        const upstream = await aiFetch(`${BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: MODEL,
            temperature: 0.1,
            messages: [
              {
                role: 'system',
                content:
                  'You are Argus Sentinel AI. Advisory only. Explain the incident concisely from the provided evidence without suggesting shell commands.',
              },
              {
                role: 'user',
                content: JSON.stringify({ type: inc.type, target: inc.target, evidence: inc.evidence || [] }),
              },
            ],
          }),
        });
        const data = await upstream.json();
        return res.json({
          ok: true,
          advisoryOnly: true,
          model: MODEL,
          explanation: String(data?.choices?.[0]?.message?.content || 'No explanation returned.'),
        });
      } catch {
        return sendError(req, res, 502, 'AI_UPSTREAM_ERROR', 'Failed to reach AdaptationLabs AI.');
      }
    }
  );

  // 12. Member invite, role update, and removal (owner, admin)
  const inviteSchema = z.object({
    email: z.string().email(),
    fullName: z.string().min(1).max(80),
    role: z.enum(['admin', 'manager', 'operator', 'staff', 'viewer']),
    assignedAgentIds: z.array(z.string()).default([]),
  });

  app.post(
    '/api/v1/orgs/:org/members/invite',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(inviteSchema),
    async (req, res) => {
      const invId = `inv_${crypto.randomBytes(6).toString('hex')}`;
      await db.collection('organizations').doc(req.orgId).collection('invitations').doc(invId).set({
        id: invId,
        orgId: req.orgId,
        ...req.validBody,
        email: req.validBody.email.toLowerCase(),
        status: 'pending',
        invitedByUid: req.user.uid,
        createdAt: Timestamp.now(),
      });
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'member.invited',
        targetId: invId,
        details: { role: req.validBody.role },
      });
      return res.status(201).json({ ok: true, invitationId: invId });
    }
  );

  const updateMemberSchema = z.object({
    role: z.enum(['owner', 'admin', 'manager', 'operator', 'staff', 'viewer']).optional(),
    assignedAgentIds: z.array(z.string()).optional(),
  });

  app.patch(
    '/api/v1/orgs/:org/members/:uid',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(updateMemberSchema),
    async (req, res) => {
      const targetUid = req.params.uid;
      if (req.validBody.role && targetUid === req.user.uid) {
        return sendError(req, res, 403, 'SELF_ROLE_EDIT_FORBIDDEN', 'You cannot edit your own role.');
      }
      const memberRef = db.collection('organizations').doc(req.orgId).collection('members').doc(targetUid);
      const snap = await memberRef.get();
      if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Member not found.');
      if (snap.data()?.role === 'owner' && req.validBody.role && req.validBody.role !== 'owner') {
        const ownersSnap = await db
          .collection('organizations')
          .doc(req.orgId)
          .collection('members')
          .where('role', '==', 'owner')
          .get();
        if (ownersSnap.size <= 1) {
          return sendError(req, res, 409, 'LAST_OWNER', 'Cannot downgrade the last owner.');
        }
      }
      const patch = {};
      if (req.validBody.role) patch.role = req.validBody.role;
      if (req.validBody.assignedAgentIds) patch.assignedAgentIds = req.validBody.assignedAgentIds;
      await memberRef.update(patch);
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'member.updated',
        targetId: targetUid,
        details: patch,
      });
      return res.json({ ok: true });
    }
  );

  app.delete(
    '/api/v1/orgs/:org/members/:uid',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    async (req, res) => {
      const targetUid = req.params.uid;
      const memberRef = db.collection('organizations').doc(req.orgId).collection('members').doc(targetUid);
      const snap = await memberRef.get();
      if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Member not found.');
      if (snap.data()?.role === 'owner') {
        const ownersSnap = await db
          .collection('organizations')
          .doc(req.orgId)
          .collection('members')
          .where('role', '==', 'owner')
          .get();
        if (ownersSnap.size <= 1) {
          return sendError(req, res, 409, 'LAST_OWNER', 'Cannot remove the last owner.');
        }
      }
      await memberRef.delete();
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'member.removed',
        targetId: targetUid,
      });
      return res.json({ ok: true });
    }
  );

  // 13. Alert settings & test alert (owner, admin)
  const alertSettingsSchema = z.object({
    emails: z.array(z.string().email()).max(20).default([]),
    telegramChatIds: z.array(z.string().min(1).max(40)).max(20).default([]),
    enabled: z.boolean().default(true),
    aiEnabled: z.boolean().default(true),
  });

  app.put(
    '/api/v1/orgs/:org/settings/alerts',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(alertSettingsSchema),
    async (req, res) => {
      await db
        .collection('organizations')
        .doc(req.orgId)
        .collection('settings')
        .doc('alerts')
        .set({ ...req.validBody, updatedAt: Timestamp.now(), updatedByUid: req.user.uid });
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'settings.alerts_updated',
        targetId: 'alerts',
      });
      return res.json({ ok: true });
    }
  );

  app.post(
    '/api/v1/orgs/:org/alerts/test',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    async (req, res) => {
      const result = await onAlert({
        orgId: req.orgId,
        agentId: 'test-alert',
        incidentId: 'test',
        event: 'test',
        target: 'ArgusHostAgent',
        reason: 'Dashboard test alert',
      });
      return res.json({ ok: true, result });
    }
  );

  // 14. Argus Sentinel 2.0 Agent Inventory, 2h Telemetry Summary, Local Incident Batch, Diagnostics
  const inventorySchema = z.object({
    hostname: z.string().min(1).max(120),
    osName: z.string().min(1).max(80),
    osVersion: z.string().max(120).default(''),
    arch: z.string().max(40).default('x86_64'),
    cpuCores: z.number().int().min(1).max(1024).default(1),
    totalMemoryBytes: z.number().nonnegative().default(0),
    uptimeSecs: z.number().nonnegative().default(0),
    disks: z.array(z.record(z.any())).max(32).default([]),
    capabilities: z.array(z.string()).max(32).default([]),
  });

  app.post('/api/v1/agent/inventory', requireAgent, validateBody(inventorySchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    await db
      .collection('organizations')
      .doc(orgId)
      .collection('machineInventory')
      .doc(agentId)
      .set({
        agentId,
        orgId,
        ...req.validBody,
        updatedAt: Timestamp.now(),
      });
    await req.agent.ref.update({
      hostname: req.validBody.hostname,
      osVersion: `${req.validBody.osName} ${req.validBody.osVersion}`.trim(),
      lastSeenAt: Timestamp.now(),
    });
    return res.json({ ok: true });
  });

  const telemetrySummarySchema = z.object({
    avgCpu: z.number().min(0).max(100),
    avgMemory: z.number().min(0).max(100),
    disks: z.array(z.object({ mount: z.string(), usedPercent: z.number() })).max(32).default([]),
    topProcesses: z.array(z.record(z.any())).max(30).default([]),
  });

  app.post('/api/v1/agent/telemetry-summary', requireAgent, validateBody(telemetrySummarySchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    await db
      .collection('organizations')
      .doc(orgId)
      .collection('telemetrySummaries')
      .add({
        agentId,
        orgId,
        ...req.validBody,
        syncedAt: Timestamp.now(),
      });
    await req.agent.ref.update({ lastSyncAt: Timestamp.now() });
    return res.json({ ok: true });
  });

  const agentIncidentEventsSchema = z.object({
    events: z
      .array(
        z.object({
          event_id: z.string().min(1).max(140),
          kind: z.string().min(1).max(60),
          payload_json: z.string().max(16_384),
        })
      )
      .min(1)
      .max(50),
  });

  app.post('/api/v1/agent/incidents', requireAgent, validateBody(agentIncidentEventsSchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    let ingested = 0;
    for (const ev of req.validBody.events) {
      let parsed = {};
      try {
        parsed = JSON.parse(ev.payload_json);
      } catch {
        parsed = {};
      }
      const incType = String(parsed.incident_type || ev.kind);
      const target = String(parsed.target || 'host');
      const incId = deterministicIncidentId(agentId, incType, target);
      const incRef = db.collection('organizations').doc(orgId).collection('incidents').doc(incId);
      const snap = await incRef.get();
      if (!snap.exists || snap.data()?.status === 'resolved') {
        const evidenceStr = parsed.evidence_json || ev.payload_json;
        const aiNote = await generateAutoIncidentNote(aiFetch, incType, target, evidenceStr);
        await incRef.set({
          agentId,
          type: incType,
          target,
          status: 'open',
          severity: String(parsed.severity || 'P2'),
          openedAt: Timestamp.now(),
          lastSeenAt: Timestamp.now(),
          evidence: [evidenceStr],
          aiNote,
        });
        await onAlert({ orgId, agentId, incidentId: incId, event: 'opened', target });
      } else {
        await incRef.update({ lastSeenAt: Timestamp.now() });
      }
      await db
        .collection('organizations')
        .doc(orgId)
        .collection('incidentEvents')
        .doc(ev.event_id.replace(/[^a-zA-Z0-9_-]/g, '_'))
        .set({
          eventId: ev.event_id,
          agentId,
          incidentId: incId,
          kind: ev.kind,
          payload: parsed,
          at: Timestamp.now(),
        });
      ingested += 1;
    }
    return res.json({ ok: true, ingested });
  });

  const diagnosticsUploadSchema = z.object({
    summary: z.string().min(1).max(500),
    logs: z.array(z.record(z.any())).max(200).default([]),
    incidentId: z.string().max(120).optional(),
  });

  app.post('/api/v1/agent/diagnostics', requireAgent, validateBody(diagnosticsUploadSchema), async (req, res) => {
    const { orgId, agentId } = req.agent;
    const docRef = await db
      .collection('organizations')
      .doc(orgId)
      .collection('diagnosticReports')
      .add({
        agentId,
        orgId,
        ...req.validBody,
        uploadedAt: Timestamp.now(),
      });
    return res.status(201).json({ ok: true, reportId: docRef.id });
  });

  // 15. Fleet & Monitoring Profile endpoints (authenticated org members)
  app.get('/api/v1/orgs/:org/fleet', requireUser, requireOrgMember, async (req, res) => {
    const agentsSnap = await db.collection('organizations').doc(req.orgId).collection('agents').get();
    let machines = agentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (req.member.role === 'staff') {
      const assigned = new Set(req.member.assignedAgentIds || []);
      machines = machines.filter((m) => assigned.has(m.id));
    }
    return res.json({ machines, total: machines.length });
  });

  const profileSchema = z.object({
    name: z.string().min(1).max(80),
    samplingIntervalSecs: z.number().int().min(5).max(3600).default(15),
    heartbeatIntervalSecs: z.number().int().min(30).max(600).default(120),
    telemetrySyncIntervalSecs: z.number().int().min(60).max(86400).default(7200),
    cpuThreshold: z.number().min(50).max(100).default(90),
    memoryThreshold: z.number().min(50).max(100).default(90),
    diskThreshold: z.number().min(50).max(100).default(90),
  });

  app.put(
    '/api/v1/orgs/:org/monitoring-profiles/:profileId',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(profileSchema),
    async (req, res) => {
      await db
        .collection('organizations')
        .doc(req.orgId)
        .collection('monitoringProfiles')
        .doc(req.params.profileId)
        .set({ ...req.validBody, updatedAt: Timestamp.now(), updatedByUid: req.user.uid });
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'monitoring_profile.updated',
        targetId: req.params.profileId,
      });
      return res.json({ ok: true });
    }
  );

  // 16. Device lifecycle actions: rename/update metadata, re-enroll, enrollment status
  const updateAgentSchema = z.object({
    name: z.string().min(1).max(80).optional(),
    environment: z.enum(['Production', 'Staging', 'Testing', 'Development']).optional(),
    group: z.string().max(60).optional(),
    tags: z.array(z.string().min(1).max(32)).max(20).optional(),
  });

  app.patch(
    '/api/v1/orgs/:org/agents/:id',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    validateBody(updateAgentSchema),
    async (req, res) => {
      const agentRef = db.collection('organizations').doc(req.orgId).collection('agents').doc(req.params.id);
      const snap = await agentRef.get();
      if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Device not found.');
      const patch = { ...req.validBody, updatedAt: Timestamp.now() };
      await agentRef.update(patch);
      await writeAudit(req.orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'agent.updated',
        targetId: req.params.id,
        details: req.validBody,
      });
      return res.json({ ok: true });
    }
  );

  app.post(
    '/api/v1/orgs/:org/agents/:id/re-enroll',
    requireUser,
    requireOrgMember,
    requireRoles(['owner', 'admin']),
    async (req, res) => {
      const orgId = req.orgId;
      const agentId = req.params.id;
      const agentRef = db.collection('organizations').doc(orgId).collection('agents').doc(agentId);
      const agentSnap = await agentRef.get();
      if (!agentSnap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Device not found.');

      const enrollmentId = `enr_${crypto.randomBytes(8).toString('hex')}`;
      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = sha256Hex(rawToken);
      const expiresAtMs = Date.now() + 10 * 60_000;
      const expiresAt = Timestamp.fromMillis(expiresAtMs);

      await agentRef.update({
        status: 'pending',
        boundUid: null,
        updatedAt: Timestamp.now(),
      });
      await db.collection('organizations').doc(orgId).collection('enrollments').doc(enrollmentId).set({
        enrollmentId,
        orgId,
        agentId,
        tokenHash,
        status: 'pending',
        createdAt: Timestamp.now(),
        expiresAt,
        createdByUid: req.user.uid,
      });

      const code = Buffer.from(
        JSON.stringify({ v: 1, orgId, enrollmentId, token: rawToken }),
        'utf8'
      ).toString('base64url');

      await writeAudit(orgId, {
        actorType: 'user',
        actorId: req.user.uid,
        action: 'enrollment.re_issued',
        targetId: agentId,
        details: { enrollmentId },
      });
      return res.status(201).json({
        enrollmentId,
        agentId,
        code,
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
    }
  );

  app.get('/api/v1/orgs/:org/enrollments/:id', requireUser, requireOrgMember, async (req, res) => {
    const snap = await db
      .collection('organizations')
      .doc(req.orgId)
      .collection('enrollments')
      .doc(req.params.id)
      .get();
    if (!snap.exists) return sendError(req, res, 404, 'NOT_FOUND', 'Enrollment not found.');
    const d = snap.data();
    return res.json({
      enrollmentId: snap.id,
      agentId: d.agentId,
      status: d.status,
    });
  });

  return app;
}
