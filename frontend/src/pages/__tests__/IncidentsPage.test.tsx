import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { IncidentsPage } from '../IncidentsPage';
import { IntegratedRecoveryWorkflow } from '../../components/recovery/IntegratedRecoveryWorkflow';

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
      canApproveRecovery: true,
    },
    registerListener: vi.fn(),
  }),
}));

vi.mock('../../lib/firebase', () => ({
  db: null,
  isFirebaseConfigured: false,
}));

describe('IncidentsPage unified workspace', () => {
  it('renders Incidents & Recovery header and empty queue without simulators', () => {
    render(
      <MemoryRouter initialEntries={['/app/incidents']}>
        <IncidentsPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Incidents & Recovery')).toBeInTheDocument();
    expect(screen.getByText('No incidents matching filter')).toBeInTheDocument();
  });

  it('renders 7-stage deterministic recovery workflow for a real Windows host service', () => {
    render(
      <IntegratedRecoveryWorkflow
        incident={{
          id: 'inc-1',
          agentId: 'ag-win-01',
          target: 'Spooler',
          title: 'Service Spooler stopped',
          status: 'open',
          severity: 'P1',
        }}
        app={{
          id: 'ag-win-01',
          displayName: 'win-prod-01',
          agentId: 'ag-win-01',
          target: 'Spooler',
        }}
      />
    );
    expect(screen.getByText(/7-Stage Deterministic Recovery Workflow/)).toBeInTheDocument();
    expect(screen.getByText(/win-prod-01/)).toBeInTheDocument();
    expect(screen.getByText('Approve & Dispatch Restart')).toBeInTheDocument();
  });
});
