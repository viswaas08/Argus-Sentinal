import { deterministicIncidentId } from '../app.js';

export function createAlertDispatcher({
  db,
  Timestamp,
  fetchImpl = globalThis.fetch,
  maxRetries = 3,
  retryDelayMs = 200,
} = {}) {
  return async function dispatchAlert(payload) {
    const { orgId, agentId, incidentId, event, target, reason } = payload;
    if (!db || !orgId) return { ok: false, error: 'Missing db or orgId' };

    let recipients = { emails: [], telegramChatIds: [], enabled: true };
    try {
      const cfgSnap = await db.collection('organizations').doc(orgId).collection('settings').doc('alerts').get();
      if (cfgSnap.exists) {
        recipients = { ...recipients, ...cfgSnap.data() };
      }
    } catch {
      // Proceed with empty recipients -> record skipped/no-recipient delivery
    }

    if (recipients.enabled === false) {
      return { ok: true, skipped: true };
    }

    const summary = `[Argus Sentinel] ${String(event || 'alert').toUpperCase()} on ${agentId} (${target || 'host'})${reason ? `: ${reason}` : ''}`;
    const deliveryResults = [];

    const deliverWithRetry = async (channel, destination, sendFn) => {
      let attempt = 0;
      let lastError = null;
      while (attempt < maxRetries) {
        attempt += 1;
        try {
          await sendFn();
          deliveryResults.push({ channel, destination, status: 'sent', attempts: attempt });
          await db.collection('organizations').doc(orgId).collection('alert_deliveries').add({
            orgId,
            agentId,
            incidentId,
            event,
            channel,
            destination,
            status: 'sent',
            attempts: attempt,
            at: Timestamp.now(),
          });
          return;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt < maxRetries && retryDelayMs > 0) {
            await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
          }
        }
      }
      deliveryResults.push({ channel, destination, status: 'failed', attempts: attempt, error: lastError });
      await db.collection('organizations').doc(orgId).collection('alert_deliveries').add({
        orgId,
        agentId,
        incidentId,
        event,
        channel,
        destination,
        status: 'failed',
        attempts: attempt,
        lastError,
        at: Timestamp.now(),
      });
    };

    const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
    for (const chatId of recipients.telegramChatIds || []) {
      await deliverWithRetry('telegram', String(chatId), async () => {
        if (!botToken) throw new Error('TELEGRAM_BOT_TOKEN not configured');
        const resp = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: summary }),
        });
        if (!resp.ok) throw new Error(`Telegram HTTP ${resp.status}`);
      });
    }

    const emailWebhook = process.env.ALERT_EMAIL_WEBHOOK_URL || '';
    for (const email of recipients.emails || []) {
      await deliverWithRetry('email', String(email), async () => {
        if (!emailWebhook) throw new Error('ALERT_EMAIL_WEBHOOK_URL not configured');
        const resp = await fetchImpl(emailWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: email, subject: summary, payload }),
        });
        if (!resp.ok) throw new Error(`Email webhook HTTP ${resp.status}`);
      });
    }

    return { ok: true, deliveries: deliveryResults };
  };
}

export async function checkOfflineAgents({
  db,
  Timestamp,
  onAlert = async () => {},
  staleAfterMs = 180_000,
  nowMs = Date.now(),
} = {}) {
  const orgsSnap = await db.collection('organizations').get();
  let markedOffline = 0;

  for (const orgDoc of orgsSnap.docs) {
    const orgId = orgDoc.id;
    const agentsSnap = await db.collection('organizations').doc(orgId).collection('agents').where('status', '==', 'ready').get();
    for (const agentDoc of agentsSnap.docs) {
      const agent = agentDoc.data();
      const lastSeenMs =
        typeof agent.lastSeenAt?.toMillis === 'function'
          ? agent.lastSeenAt.toMillis()
          : Number(agent.lastSeenAt || 0);
      if (!lastSeenMs || nowMs - lastSeenMs < staleAfterMs) continue;

      await db.collection('organizations').doc(orgId).collection('agents').doc(agentDoc.id).update({
        status: 'offline',
      });
      const incidentId = deterministicIncidentId(agentDoc.id, 'machine_offline', agentDoc.id);
      const incRef = db.collection('organizations').doc(orgId).collection('incidents').doc(incidentId);
      const incSnap = await incRef.get();
      if (!incSnap.exists || incSnap.data()?.status === 'resolved') {
        await incRef.set({
          incidentId,
          orgId,
          agentId: agentDoc.id,
          type: 'machine_offline',
          target: agentDoc.id,
          status: 'open',
          severity: 'critical',
          openedAt: Timestamp.now(),
          lastSeenAt: Timestamp.now(),
          evidence: { missedHeartbeatMs: nowMs - lastSeenMs },
        });
        await onAlert({ orgId, agentId: agentDoc.id, incidentId, event: 'opened', target: agentDoc.id });
      }
      markedOffline += 1;
    }
  }
  return markedOffline;
}
