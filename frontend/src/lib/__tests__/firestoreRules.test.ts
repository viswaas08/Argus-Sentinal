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

  it('enforces bound agent identity, revocation check, and metadata-only updates', () => {
    expect(rules).toContain('function isBoundAgent(orgId, agentId)');
    expect(rules).toContain("status != 'revoked'");
    expect(rules).toContain('boundUid == request.auth.uid');
    expect(rules).toContain('affectedKeys().hasOnly([');
    expect(rules).toContain("'lastHeartbeat'");
    expect(rules).toContain('request.resource.data.status == resource.data.status');
  });

  it('protects audit logs as append-only', () => {
    expect(rules).toContain('match /audit_logs/{logId}');
    expect(rules).toContain('allow update, delete: if false;');
  });

  it('enforces single-use non-expired enrollment claim and protects owner membership', () => {
    expect(rules).toContain('resource.data.expiresAt > request.time');
    expect(rules).toContain("request.resource.data.status == 'claimed'");
    expect(rules).toContain('userId != get(/databases/$(database)/documents/organizations/$(orgId)).data.ownerUid');
    expect(rules).toContain("request.resource.data.role != 'owner'");
  });

  it('prevents staff from approving remote commands', () => {
    expect(rules).toContain('function canApproveRecovery(orgId)');
    expect(rules).toContain("memberRole(orgId) == 'manager'");
    expect(rules).not.toContain("memberRole(orgId) == 'staff'");
  });
});
