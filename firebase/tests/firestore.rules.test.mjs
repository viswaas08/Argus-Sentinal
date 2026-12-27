import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rules = fs.readFileSync(path.resolve(__dirname, '..', 'firestore.rules'), 'utf8');

const testEnv = await initializeTestEnvironment({
  projectId: 'argus-sentinal-rules-test',
  firestore: { rules },
});

try {
  // Seed test data with security rules disabled
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'organizations/org-a'), {
      id: 'org-a',
      name: 'Org A',
      type: 'organization',
      ownerUid: 'owner-a',
    });
    await setDoc(doc(db, 'organizations/org-a/members/owner-a'), {
      uid: 'owner-a',
      orgId: 'org-a',
      role: 'owner',
      status: 'active',
    });
    await setDoc(doc(db, 'organizations/org-a/members/staff-a'), {
      uid: 'staff-a',
      orgId: 'org-a',
      role: 'staff',
      status: 'active',
      assignedAgentIds: ['agent-1'],
    });
    await setDoc(doc(db, 'organizations/org-a/members/viewer-a'), {
      uid: 'viewer-a',
      orgId: 'org-a',
      role: 'viewer',
      status: 'active',
    });
    await setDoc(doc(db, 'organizations/org-a/agents/agent-1'), {
      agentId: 'agent-1',
      orgId: 'org-a',
      status: 'ready',
    });
    await setDoc(doc(db, 'organizations/org-a/agents/agent-2'), {
      agentId: 'agent-2',
      orgId: 'org-a',
      status: 'ready',
    });
    await setDoc(doc(db, 'organizations/org-a/incidents/inc-1'), {
      orgId: 'org-a',
      agentId: 'agent-1',
      status: 'open',
    });
    await setDoc(doc(db, 'organizations/org-a/incidents/inc-2'), {
      orgId: 'org-a',
      agentId: 'agent-2',
      status: 'open',
    });
    await setDoc(doc(db, 'organizations/org-a/audit_logs/aud-1'), {
      orgId: 'org-a',
      action: 'test',
    });

    await setDoc(doc(db, 'organizations/org-b'), {
      id: 'org-b',
      name: 'Org B',
      type: 'organization',
      ownerUid: 'owner-b',
    });
    await setDoc(doc(db, 'organizations/org-b/members/owner-b'), {
      uid: 'owner-b',
      orgId: 'org-b',
      role: 'owner',
      status: 'active',
    });
    await setDoc(doc(db, 'organizations/org-b/agents/agent-b1'), {
      agentId: 'agent-b1',
      orgId: 'org-b',
      status: 'ready',
    });
  });

  const ownerA = testEnv.authenticatedContext('owner-a').firestore();
  const staffA = testEnv.authenticatedContext('staff-a').firestore();
  const viewerA = testEnv.authenticatedContext('viewer-a').firestore();
  const ownerB = testEnv.authenticatedContext('owner-b').firestore();

  // 1. Staff can read assigned agent-1 & inc-1, but DENIED on unassigned agent-2 & inc-2
  await assertSucceeds(getDoc(doc(staffA, 'organizations/org-a/agents/agent-1')));
  await assertFails(getDoc(doc(staffA, 'organizations/org-a/agents/agent-2')));
  await assertSucceeds(getDoc(doc(staffA, 'organizations/org-a/incidents/inc-1')));
  await assertFails(getDoc(doc(staffA, 'organizations/org-a/incidents/inc-2')));

  // 2. Wrong role: staff and viewer denied audit_logs; ownerA allowed
  await assertFails(getDoc(doc(staffA, 'organizations/org-a/audit_logs/aud-1')));
  await assertFails(getDoc(doc(viewerA, 'organizations/org-a/audit_logs/aud-1')));
  await assertSucceeds(getDoc(doc(ownerA, 'organizations/org-a/audit_logs/aud-1')));

  // 3. Other organization denied
  await assertFails(getDoc(doc(ownerA, 'organizations/org-b/agents/agent-b1')));
  await assertFails(getDoc(doc(ownerB, 'organizations/org-a/agents/agent-1')));
  await assertFails(getDoc(doc(ownerB, 'organizations/org-a/incidents/inc-1')));

  // 4. Clients cannot write agents, enrollments, metrics, incidents, remote_commands, verificationResults, audit_logs
  for (const col of [
    'agents/new-a',
    'enrollments/enr-1',
    'metrics/met-1',
    'incidents/inc-new',
    'remote_commands/cmd-1',
    'verificationResults/ver-1',
    'audit_logs/aud-new',
  ]) {
    await assertFails(setDoc(doc(ownerA, `organizations/org-a/${col}`), { orgId: 'org-a' }));
  }

  console.log('ALL_FIRESTORE_EMULATOR_RULES_TESTS_PASSED');
} finally {
  await testEnv.cleanup();
}
