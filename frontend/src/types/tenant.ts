export type WorkspaceType = 'individual' | 'organization';

export type HumanRole = 'owner' | 'admin' | 'manager' | 'operator' | 'staff' | 'viewer';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  status: 'active' | 'suspended';
  plan: WorkspaceType;
  createdAt: string;
  lastLoginAt?: string;
  aiWorkerUrl?: string | null;
}

export interface Organization {
  id: string;
  name: string;
  type: WorkspaceType;
  description?: string;
  organizationName?: string;
  ownerUid: string;
  status: 'active' | 'suspended';
  plan: 'spark' | 'pro' | 'enterprise';
  createdAt: string;
  usageLimits?: {
    maxAgents: number;
    metricIntervalSeconds: number;
  };
}

export interface OrganizationMember {
  uid: string;
  orgId: string;
  email: string;
  displayName: string;
  role: HumanRole;
  status: 'active' | 'suspended';
  joinedAt: string;
  assignedApplicationIds?: string[];
}

export interface Invitation {
  id: string;
  orgId: string;
  orgName?: string;
  fullName: string;
  email: string;
  role: Exclude<HumanRole, 'owner'>;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'revoked';
  invitedByUid: string;
  createdAt: string;
  expiresAt: string;
  resentAt?: string;
  assignedApplicationIds?: string[];
}

export interface AuditLogEntry {
  id?: string;
  orgId: string;
  actorUid: string;
  actorRole: HumanRole | 'platform_admin' | 'system';
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}
