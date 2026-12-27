import { describe, it, expect } from 'vitest';
import { filterByAssignedSystems, getPermissionsForRole } from '../permissions';

describe('Multi-tenant Role Permissions (Section 5 Matrix)', () => {
  it('grants individual owner personal machine/alert/audit/restart permissions without org member management', () => {
    const perms = getPermissionsForRole('owner', 'individual');
    expect(perms.canManageMachines).toBe(true);
    expect(perms.canSetAlertRecipients).toBe(true);
    expect(perms.canViewAuditLogs).toBe(true);
    expect(perms.canApproveRecovery).toBe(true);
    expect(perms.canAcknowledgeIncidents).toBe(true);
    expect(perms.canManageMembers).toBe(false);
  });

  it('grants organization owner and admin full permissions', () => {
    for (const role of ['owner', 'admin'] as const) {
      const perms = getPermissionsForRole(role, 'organization');
      expect(perms.canManageMembers).toBe(true);
      expect(perms.canManageMachines).toBe(true);
      expect(perms.canSetAlertRecipients).toBe(true);
      expect(perms.canViewAuditLogs).toBe(true);
      expect(perms.canApproveRecovery).toBe(true);
      expect(perms.canAcknowledgeIncidents).toBe(true);
      expect(perms.canViewAllMachines).toBe(true);
      expect(perms.assignedOnly).toBe(false);
    }
  });

  it('allows manager to approve restart and acknowledge, but not manage members, machines, alerts, or audit logs', () => {
    const perms = getPermissionsForRole('manager', 'organization');
    expect(perms.canManageMembers).toBe(false);
    expect(perms.canManageMachines).toBe(false);
    expect(perms.canSetAlertRecipients).toBe(false);
    expect(perms.canViewAuditLogs).toBe(false);
    expect(perms.canApproveRecovery).toBe(true);
    expect(perms.canAcknowledgeIncidents).toBe(true);
    expect(perms.canViewAllMachines).toBe(true);
  });

  it('allows operator to acknowledge and view all machines, but not approve restart', () => {
    const op = getPermissionsForRole('operator', 'organization');
    expect(op.canApproveRecovery).toBe(false);
    expect(op.canAcknowledgeIncidents).toBe(true);
    expect(op.canViewAllMachines).toBe(true);
    expect(op.assignedOnly).toBe(false);
  });

  it('restricts staff to assigned machines only for viewing and acknowledging', () => {
    const staff = getPermissionsForRole('staff', 'organization');
    expect(staff.canApproveRecovery).toBe(false);
    expect(staff.canAcknowledgeIncidents).toBe(true);
    expect(staff.canViewAllMachines).toBe(false);
    expect(staff.assignedOnly).toBe(true);

    const machines = [{ id: 'm-1' }, { id: 'm-2' }];
    expect(
      filterByAssignedSystems(machines, { role: 'staff', assignedAgentIds: ['m-2'] })
    ).toEqual([{ id: 'm-2' }]);
    expect(filterByAssignedSystems(machines, { role: 'staff', assignedAgentIds: [] })).toEqual([]);
  });

  it('allows viewer to view all machines and incidents with zero mutating permissions', () => {
    const viewer = getPermissionsForRole('viewer', 'organization');
    expect(viewer.canViewAllMachines).toBe(true);
    expect(viewer.canAcknowledgeIncidents).toBe(false);
    expect(viewer.canApproveRecovery).toBe(false);
    expect(viewer.canManageMembers).toBe(false);
  });

  it('denies all permissions when role is null', () => {
    const perms = getPermissionsForRole(null, 'organization');
    expect(perms.canViewAllMachines).toBe(false);
    expect(perms.canAcknowledgeIncidents).toBe(false);
    expect(perms.canApproveRecovery).toBe(false);
  });
});
