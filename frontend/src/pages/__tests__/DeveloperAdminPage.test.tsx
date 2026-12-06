import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { deriveAgentStatus } from '../../lib/agentStatus';
import { DeveloperAdminPage } from '../DeveloperAdminPage';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'ordinary-user', email: 'user@example.com' },
    isPlatformAdmin: false,
    loading: false,
  }),
}));

describe('Developer Admin Console', () => {
  it('denies access to ordinary non-platform-admin users', () => {
    render(
      <MemoryRouter>
        <DeveloperAdminPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
  });

  it('derives agent status from heartbeat freshness rather than stored online flag', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(deriveAgentStatus('active', '2026-12-05T11:59:30Z', now)).toBe('online');
    expect(deriveAgentStatus('active', '2026-12-05T11:57:00Z', now)).toBe('degraded');
    expect(deriveAgentStatus('active', '2026-12-05T11:50:00Z', now)).toBe('offline');
    expect(deriveAgentStatus('revoked', '2026-12-05T11:59:59Z', now)).toBe('revoked');
    expect(deriveAgentStatus('pending', undefined, now)).toBe('pending');
  });
});
