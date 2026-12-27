import type { HumanRole, WorkspaceType } from '../types/tenant';

export interface RolePermissions {
  canManageMembers: boolean;
  canManageMachines: boolean;
  canManageOrgSettings: boolean;
  canSetAlertRecipients: boolean;
  canViewAuditLogs: boolean;
  canApproveRecovery: boolean;
  canAcknowledgeIncidents: boolean;
  canViewAllMachines: boolean;
  assignedOnly: boolean;
  // Compatibility aliases
  canRegisterAgents: boolean;
  canRevokeAgents: boolean;
  canAssignIncidents: boolean;
  canRequestRecovery: boolean;
  canManageSubscription: boolean;
  canViewFinOps: boolean;
}

export function getPermissionsForRole(
  role: HumanRole | null,
  workspaceType: WorkspaceType
): RolePermissions {
  if (!role) {
    return {
      canManageMembers: false,
      canManageMachines: false,
      canManageOrgSettings: false,
      canSetAlertRecipients: false,
      canViewAuditLogs: false,
      canApproveRecovery: false,
      canAcknowledgeIncidents: false,
      canViewAllMachines: false,
      assignedOnly: true,
      canRegisterAgents: false,
      canRevokeAgents: false,
      canAssignIncidents: false,
      canRequestRecovery: false,
      canManageSubscription: false,
      canViewFinOps: false,
    };
  }

  if (workspaceType === 'individual' && role === 'owner') {
    return {
      canManageMembers: false,
      canManageMachines: true,
      canManageOrgSettings: true,
      canSetAlertRecipients: true,
      canViewAuditLogs: true,
      canApproveRecovery: true,
      canAcknowledgeIncidents: true,
      canViewAllMachines: true,
      assignedOnly: false,
      canRegisterAgents: true,
      canRevokeAgents: true,
      canAssignIncidents: false,
      canRequestRecovery: true,
      canManageSubscription: false,
      canViewFinOps: false,
    };
  }

  switch (role) {
    case 'owner':
    case 'admin':
      return {
        canManageMembers: true,
        canManageMachines: true,
        canManageOrgSettings: true,
        canSetAlertRecipients: true,
        canViewAuditLogs: true,
        canApproveRecovery: true,
        canAcknowledgeIncidents: true,
        canViewAllMachines: true,
        assignedOnly: false,
        canRegisterAgents: true,
        canRevokeAgents: true,
        canAssignIncidents: true,
        canRequestRecovery: true,
        canManageSubscription: true,
        canViewFinOps: false,
      };
    case 'manager':
      return {
        canManageMembers: false,
        canManageMachines: false,
        canManageOrgSettings: false,
        canSetAlertRecipients: false,
        canViewAuditLogs: false,
        canApproveRecovery: true,
        canAcknowledgeIncidents: true,
        canViewAllMachines: true,
        assignedOnly: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: true,
        canRequestRecovery: true,
        canManageSubscription: false,
        canViewFinOps: false,
      };
    case 'operator':
      return {
        canManageMembers: false,
        canManageMachines: false,
        canManageOrgSettings: false,
        canSetAlertRecipients: false,
        canViewAuditLogs: false,
        canApproveRecovery: false,
        canAcknowledgeIncidents: true,
        canViewAllMachines: true,
        assignedOnly: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: false,
        canRequestRecovery: false,
        canManageSubscription: false,
        canViewFinOps: false,
      };
    case 'staff':
      return {
        canManageMembers: false,
        canManageMachines: false,
        canManageOrgSettings: false,
        canSetAlertRecipients: false,
        canViewAuditLogs: false,
        canApproveRecovery: false,
        canAcknowledgeIncidents: true,
        canViewAllMachines: false,
        assignedOnly: true,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: false,
        canRequestRecovery: false,
        canManageSubscription: false,
        canViewFinOps: false,
      };
    case 'viewer':
      return {
        canManageMembers: false,
        canManageMachines: false,
        canManageOrgSettings: false,
        canSetAlertRecipients: false,
        canViewAuditLogs: false,
        canApproveRecovery: false,
        canAcknowledgeIncidents: false,
        canViewAllMachines: true,
        assignedOnly: false,
        canRegisterAgents: false,
        canRevokeAgents: false,
        canAssignIncidents: false,
        canRequestRecovery: false,
        canManageSubscription: false,
        canViewFinOps: false,
      };
  }
}

/**
 * Scopes workspace items (machines, metrics, incidents) to the systems explicitly
 * assigned to a staff member.
 */
export function filterByAssignedSystems<T extends object>(
  items: T[],
  membership: { role: HumanRole; assignedApplicationIds?: string[]; assignedAgentIds?: string[] } | null | undefined
): T[] {
  if (!membership) return items;
  if (membership.role !== 'staff') return items;
  const allowed = membership.assignedAgentIds ?? membership.assignedApplicationIds ?? [];
  const allowedSet = new Set(allowed.map((id) => id.toLowerCase()));
  return items.filter((item) => {
    const rec = item as Record<string, unknown>;
    const candidate = String(rec.agentId || rec.applicationId || rec.id || '').toLowerCase();
    return allowedSet.has(candidate);
  });
}
