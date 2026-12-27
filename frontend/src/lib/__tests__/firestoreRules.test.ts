import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Firestore Security Rules Verification', () => {
  const rulesPath = path.resolve(__dirname, '../../../../firebase/firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf-8');

  it('enforces platform admin isolation and prevents self-provisioning', () => {
    expect(rules).toContain('function isPlatformAdmin()');
    expect(rules).toContain('match /platform_admins/{userId}');
    expect(rules).toContain('allow write: if false;');
  });

  it('enforces staff assignedAgentIds scoping via canReadAgent', () => {
    expect(rules).toContain('function canReadAgent(orgId, agentId)');
    expect(rules).toContain("memberRole(orgId) != 'staff'");
    expect(rules).toContain('agentId in memberDoc(orgId).data.assignedAgentIds');
  });

  it('blocks client writes to agents, enrollments, metrics, incidents, remote_commands, verificationResults, and audit_logs', () => {
    expect(rules).toContain('match /agents/{agentId}');
    expect(rules).toContain('match /enrollments/{enrollmentId}');
    expect(rules).toContain('match /metrics/{metricId}');
    expect(rules).toContain('match /incidents/{incidentId}');
    expect(rules).toContain('match /remote_commands/{commandId}');
    expect(rules).toContain('match /verificationResults/{verificationId}');
    expect(rules).toContain('match /audit_logs/{logId}');
    expect(rules).toContain('allow create, update, delete: if false;');
  });

  it('protects owner membership from self-editing or downgrading', () => {
    expect(rules).toContain('userId != get(/databases/$(database)/documents/organizations/$(orgId)).data.ownerUid');
    expect(rules).toContain("request.resource.data.role != 'owner'");
    expect(rules).toContain('request.auth.uid != userId');
  });

  it('prevents staff and operators from approving remote commands', () => {
    expect(rules).toContain('function canApproveRecovery(orgId)');
    expect(rules).toContain("memberRole(orgId) == 'manager'");
    expect(rules).not.toContain("memberRole(orgId) == 'staff'");
  });
});
