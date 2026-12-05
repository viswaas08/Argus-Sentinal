import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IntegrationCenterPage } from '../pages/IntegrationCenterPage';

vi.mock('../services/firebase', () => ({
  db: null,
}));

vi.mock('../services/tauriBridge', () => ({
  invokeHostIpc: vi.fn(async () => ({ ok: true })),
}));

describe('Agentic Integration Center', () => {
  it('requires connection test before approval and supports discovery', async () => {
    render(
      <IntegrationCenterPage
        machine={{
          orgId: 'org-1',
          orgName: 'Acme Corp',
          agentId: 'ag-1',
          machineName: 'prod-01',
          environment: 'Production',
        }}
      />
    );

    const approveBtn = screen.getByText('Approve & Register').closest('button');
    expect(approveBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Target (URL, service, socket, path)'), {
      target: { value: 'https://api.example.com/health' },
    });
    fireEvent.click(screen.getByText('Test Connection'));

    await waitFor(() => expect(approveBtn).not.toBeDisabled());
    fireEvent.click(approveBtn!);

    await waitFor(() => expect(screen.getByText('Monitoring')).toBeInTheDocument());
  });
});
