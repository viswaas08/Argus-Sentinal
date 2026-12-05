import { describe, it, expect } from 'vitest';
import { getPermissionsForRole } from '../permissions';

describe('Multi-tenant Role Permissions', () => {
  it('grants individual owner full personal permissions without org member management', () => {
    const perms = getPermissionsForRole('owner', 'individual');
    expect(perms.canRegisterAgents).toBe(true);
    expect(perms.canApproveRecovery).toBe(true);
    expect(perms.canManageMembers).toBe(false);
    expect(perms.canManageSubscription).toBe(false);
  });

  it('grants organization admin full org permissions', () => {
    const perms = getPermissionsForRole('admin', 'organization');
    expect(perms.canManageOrgSettings).toBe(true);
    expect(perms.canManageMembers).toBe(true);
    expect(perms.canApproveRecovery).toBe(true);
    expect(perms.canManageSubscription).toBe(true);
  });

  it('allows manager to approve recovery and assign incidents but not manage org or subscription', () => {
    const perms = getPermissionsForRole('manager', 'organization');
    expect(perms.canAssignIncidents).toBe(true);
    expect(perms.canApproveRecovery).toBe(true);
    expect(perms.canManageOrgSettings).toBe(false);
    expect(perms.canManageSubscription).toBe(false);
  });

  it('allows staff to request recovery but strictly forbids approval and user management', () => {
    const perms = getPermissionsForRole('staff', 'organization');
    expect(perms.canRequestRecovery).toBe(true);
    expect(perms.canApproveRecovery).toBe(false);
    expect(perms.canManageMembers).toBe(false);
    expect(perms.canManageOrgSettings).toBe(false);
  });

  it('denies all permissions when role is null', () => {
    const perms = getPermissionsForRole(null, 'organization');
    expect(Object.values(perms).every((v) => v === false)).toBe(true);
  });

  it('allows operator to request recovery and denies viewer all mutating actions', () => {
    const op = getPermissionsForRole('operator', 'organization');
    expect(op.canRequestRecovery).toBe(true);
    expect(op.canApproveRecovery).toBe(false);

    const viewer = getPermissionsForRole('viewer', 'organization');
    expect(Object.values(viewer).every((v) => v === false)).toBe(true);
  });
});
