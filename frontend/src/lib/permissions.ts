import type { HumanRole, WorkspaceType } from '../types/tenant';

export interface RolePermissions {
  canManageOrgSettings: boolean;
  canManageMembers: boolean;
  canRegisterAgents: boolean;
  canRevokeAgents: boolean;
  canAssignIncidents: boolean;
  canRequestRecovery: boolean;
  canApproveRecovery: boolean;
  canViewAuditLogs: boolean;
  canManageSubscription: boolean;
  canViewFinOps: boolean;
}

export function getPermissionsForRole(
  role: HumanRole | null,
  workspaceType: WorkspaceType
): RolePermissions {
  if (!role) {
    return {
      canManageOrgSettings: false,
      canManageMembers: false,
      canRegisterAgents: false,
      canRevokeAgents: false,
      canAssignIncidents: false,
      canRequestRecovery: false,
      canApproveRecovery: false,
      canViewAuditLogs: false,
      canManageSubscription: false,
      canViewFinOps: false,
    };
  }

  if (workspaceType === 'individual' && role === 'owner') {
    return {
      canManageOrgSettings: true,
      canManageMembers: false,
      canRegisterAgents: true,
      canRevokeAgents: true,
      canAssignIncidents: false,
      canRequestRecovery: true,
      canApproveRecovery: true,
      canViewAuditLogs: true,
      canManageSubscription: false,
      canViewFinOps: true,
    };
  }

  switch (role) {
    case 'owner':
    case 'admin':
      return {
        canManageOrgSettings: true,
        canManageMembers: true,
        canRegisterAgents: true,
        canRevokeAgents: true,
        canAssignIncidents: true,
        canRequestRecovery: true,
        canApproveRecovery: true,
        canViewAuditLogs: true,
        canManageSubscription: true,
        canViewFinOps: true,
      };
    case 'manager':
      return {
        canManageOrgSettings: false,
        canManageMembers: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: true,
        canRequestRecovery: true,
        canApproveRecovery: true,
        canViewAuditLogs: false,
        canManageSubscription: false,
        canViewFinOps: true,
      };
    case 'operator':
    case 'staff':
      return {
        canManageOrgSettings: false,
        canManageMembers: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: false,
        canRequestRecovery: true,
        canApproveRecovery: false,
        canViewAuditLogs: false,
        canManageSubscription: false,
        canViewFinOps: false,
      };
    case 'viewer':
      return {
        canManageOrgSettings: false,
        canManageMembers: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: false,
        canRequestRecovery: false,
        canApproveRecovery: false,
        canViewAuditLogs: false,
        canManageSubscription: false,
        canViewFinOps: false,
      };
  }
}

/**
 * Scopes workspace items (applications, incidents, telemetry) to the systems explicitly
 * assigned to a staff member. Owners and admins always retain full workspace visibility.
 */
export function filterByAssignedSystems<T extends object>(
  items: T[],
  membership: { role: HumanRole; assignedApplicationIds?: string[] } | null | undefined
): T[] {
  if (!membership) return items;
  if (membership.role === 'owner' || membership.role === 'admin') return items;
  const allowed = membership.assignedApplicationIds;
  if (!allowed || allowed.length === 0) return items;
  const allowedSet = new Set(allowed.map((id) => id.toLowerCase()));
  return items.filter((item) => {
    const rec = item as Record<string, unknown>;
    const candidate = String(rec.applicationId || rec.agentId || rec.id || '').toLowerCase();
    return allowedSet.has(candidate);
  });
}
