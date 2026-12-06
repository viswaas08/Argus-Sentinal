import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceLayout } from '../../components/WorkspaceLayout';
import { IntegrationsPage } from '../IntegrationsPage';
import { ProfilePage } from '../ProfilePage';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice' },
    profile: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice', status: 'active', plan: 'individual', createdAt: '2026-12-05' },
    isPlatformAdmin: false,
    loading: false,
    updateUserProfile: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock('../../contexts/TenantContext', () => ({
  useTenant: () => ({
    workspaces: [
      { org: { id: 'personal_uid-123', name: "Alice's Workspace", type: 'individual', ownerUid: 'uid-123', status: 'active', plan: 'spark', createdAt: '2026-12-05' }, role: 'owner' },
      { org: { id: 'org_team_1', name: 'Prod Ops Team', type: 'organization', ownerUid: 'uid-123', status: 'active', plan: 'spark', createdAt: '2026-12-05' }, role: 'admin' },
    ],
    activeWorkspace: { org: { id: 'personal_uid-123', name: "Alice's Workspace", type: 'individual', ownerUid: 'uid-123', status: 'active', plan: 'spark', createdAt: '2026-12-05' }, role: 'owner' },
    pendingInvitations: [
      { id: 'inv-1', orgId: 'org-2', orgName: 'SRE Team', fullName: 'Alice', email: 'alice@example.com', role: 'operator', status: 'pending', invitedByUid: 'u0', createdAt: '2026-12-05', expiresAt: '2026-12-12' },
    ],
    permissions: {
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
    },
    loading: false,
    error: null,
    switchWorkspace: vi.fn(),
    ensurePersonalWorkspace: vi.fn(),
    createOrganization: vi.fn(),
    deleteWorkspace: vi.fn(),
    acceptInvitation: vi.fn(),
    declineInvitation: vi.fn(),
    registerListener: vi.fn(),
    refreshWorkspaces: vi.fn(),
  }),
}));

describe('Workspaces, Profile, and Integrations UI', () => {
  it('renders both Individual and Team workspaces in workspace selector', () => {
    render(
      <MemoryRouter>
        <WorkspaceLayout />
      </MemoryRouter>
    );
    const select = screen.getByLabelText('Workspace') as HTMLSelectElement;
    expect(select.options.length).toBe(2);
    expect(select.options[0].text).toContain('Individual');
    expect(select.options[1].text).toContain('Team');
  });

  it('displays pending team invitations and UID on ProfilePage', () => {
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    );
    expect(screen.getByText(/SRE Team/)).toBeInTheDocument();
    expect(screen.getByText(/Firebase UID: uid-123/)).toBeInTheDocument();
    expect(screen.getByText('Accept')).toBeInTheDocument();
  });

  it('requires connection test and blocks Docker port 2375 in IntegrationsPage', () => {
    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>
    );
    const regBtn = screen.getByText('Register Integration').closest('button');
    expect(regBtn).toBeDisabled();

    const select = screen.getByDisplayValue('HTTP/HTTPS Health Checks');
    fireEvent.change(select, { target: { value: 'docker' } });
    fireEvent.change(screen.getByPlaceholderText('Target (URL, service, socket, path)'), {
      target: { value: 'tcp://127.0.0.1:2375' },
    });
    fireEvent.click(screen.getByText('Test Connection'));
    expect(screen.getByText(/2375 is prohibited/)).toBeInTheDocument();
    expect(regBtn).toBeDisabled();
  });
});
