import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { IncidentsPage } from '../IncidentsPage';
import { IntegratedRecoveryWorkflow } from '../../components/recovery/IntegratedRecoveryWorkflow';
import type { SimApplicationRecord } from '../ApplicationsPage';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice' },
    profile: { uid: 'uid-123', email: 'alice@example.com', displayName: 'Alice' },
    loading: false,
  }),
}));

vi.mock('../../contexts/TenantContext', () => ({
  useTenant: () => ({
    activeWorkspace: {
      org: { id: 'org-1', name: 'Ops Team', type: 'organization' },
      role: 'owner',
    },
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
    registerListener: vi.fn(),
  }),
}));

vi.mock('../../lib/firebase', () => ({
  db: null,
  isFirebaseConfigured: false,
}));

describe('IncidentsPage unified workspace', () => {
  it('renders Incidents & Recovery header, priority strip, and filters without crashing', () => {
    render(
      <MemoryRouter initialEntries={['/app/incidents']}>
        <IncidentsPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Incidents & Recovery')).toBeInTheDocument();
    expect(screen.getAllByText('P1 Critical').length).toBeGreaterThan(0);
    expect(screen.getByText('No matching incidents')).toBeInTheDocument();
  });

  it('walks through target validation, capability discovery, preview, and approval in IntegratedRecoveryWorkflow', () => {
    const mockApp = {
      id: 'windows-health-simulator',
      displayName: 'Windows Health Simulator',
      connectionType: 'firestore_db',
      enabled: true,
    } as unknown as SimApplicationRecord;

    const mockIncident = {
      id: 'inc-1',
      applicationId: 'windows-health-simulator',
      title: 'Database dependency unhealthy',
      status: 'open',
      priorityBand: 'P1',
      recommendedActionId: 'restart-simulated-service',
    };

    render(<IntegratedRecoveryWorkflow incident={mockIncident} apps={[mockApp]} />);
    expect(screen.getByText(/Windows Health Simulator/)).toBeInTheDocument();
    expect(screen.getByText(/Database dependency unhealthy/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Discover supported capabilities'));
    fireEvent.click(screen.getByText('Continue to Preview'));
    fireEvent.click(screen.getByText('Generate recovery preview'));
    expect(screen.getByText('4. Non-mutating preview')).toBeInTheDocument();
    expect(screen.getByText('Approve recovery action')).toBeInTheDocument();
  });
});
