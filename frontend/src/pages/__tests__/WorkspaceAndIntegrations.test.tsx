import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceLayout } from '../../components/WorkspaceLayout';
import { FleetPage } from '../fleet/FleetPage';
import { ProfilePage } from '../ProfilePage';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice' },
    profile: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice', status: 'active' },
    isPlatformAdmin: false,
    loading: false,
    signOut: vi.fn(),
  }),
}));

vi.mock('../../contexts/TenantContext', () => ({
  useTenant: () => ({
    workspaces: [
      { org: { id: 'personal_uid-123', name: "Alice's Workspace", type: 'individual', ownerUid: 'uid-123' }, role: 'owner' },
      { org: { id: 'org_team_1', name: 'Prod Ops Team', type: 'organization', ownerUid: 'uid-123' }, role: 'admin' },
    ],
    activeWorkspace: { org: { id: 'personal_uid-123', name: "Alice's Workspace", type: 'individual', ownerUid: 'uid-123' }, role: 'owner' },
    permissions: {
      canManageOrgSettings: true,
      canApproveRecovery: true,
    },
    loading: false,
    error: null,
    switchWorkspace: vi.fn(),
    ensurePersonalWorkspace: vi.fn(),
    createOrganization: vi.fn(),
    registerListener: vi.fn(),
  }),
}));

describe('Argus 2.0 Workspaces, Fleet, and Settings UI', () => {
  it('renders workspace selector and Argus 2.0 navigation without simulators', () => {
    render(
      <MemoryRouter>
        <WorkspaceLayout />
      </MemoryRouter>
    );
    const select = screen.getByLabelText('Active workspace') as HTMLSelectElement;
    expect(select.options.length).toBe(2);
    expect(screen.getByText('Infrastructure Fleet')).toBeInTheDocument();
    expect(screen.getByText('Logs & Diagnostics')).toBeInTheDocument();
    expect(screen.queryByText(/Simulator/i)).not.toBeInTheDocument();
  });

  it('renders FleetPage inventory and Add Machine enrollment', () => {
    render(
      <MemoryRouter>
        <FleetPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Managed Machines')).toBeInTheDocument();
    expect(screen.getByText(/Fleet Inventory/)).toBeInTheDocument();
  });

  it('renders ProfilePage with sync interval controls and Danger Zone', () => {
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    );
    expect(screen.getByText('Workspace & Agent Settings')).toBeInTheDocument();
    expect(screen.getByText('Clear Workspace Logs & Reset')).toBeInTheDocument();
  });
});
