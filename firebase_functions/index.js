'use strict';

const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { GoogleAuth } = require('google-auth-library');

const auth = new GoogleAuth();

/**
 * Optional legacy trigger when a Host Agent creates a metric document under
 * organizations/{orgId}/metrics/{metricId}. Note: the authoritative Argus AI
 * Runtime runs locally as a managed Windows Service or Linux systemd service
 * (no Cloud Run deployment is required).
 */
exports.onMetricCreated = onDocumentCreated(
  {
    document: 'organizations/{orgId}/metrics/{metricId}',
    region: process.env.ARGUS_FUNCTION_REGION || 'us-central1',
    retry: true,
    maxInstances: 20,
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const { orgId, metricId } = event.params;
    const payload = snap.data() || {};

    if (payload.synthetic === true && payload.allowSyntheticTest !== true) {
      return;
    }

    if (payload.orgId !== orgId || !payload.agentId) {
      console.warn(JSON.stringify({ event: 'metric_rejected_tenant_mismatch', orgId, metricId }));
      return;
    }

    const workerBase = (process.env.ARGUS_WORKER_URL || '').replace(/\/$/, '');
    if (!workerBase) {
      throw new Error('ARGUS_WORKER_URL environment variable is not configured');
    }

    const targetUrl = `${workerBase}/internal/events/metric-created`;
    const client = await auth.getIdTokenClient(workerBase);

    const resp = await client.request({
      url: targetUrl,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Correlation-Id': event.id,
      },
      data: {
        orgId,
        metricId,
        eventId: event.id,
        payload,
      },
      timeout: 15000,
    });

    if (resp.status >= 500) {
      throw new Error(`Transient AI worker error (${resp.status})`);
    }
  }
);
