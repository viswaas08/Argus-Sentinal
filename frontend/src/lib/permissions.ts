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
