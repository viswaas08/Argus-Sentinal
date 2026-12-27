import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RegistrationPage } from '../pages/RegistrationPage';

const mocks = vi.hoisted(() => ({
  invokeHostIpc: vi.fn(),
}));

vi.mock('../services/tauriBridge', () => ({
  invokeHostIpc: mocks.invokeHostIpc,
}));

describe('Connection Center Canonical Registration', () => {
  it('renders single-code paste UI without requiring Firebase web sign-in', () => {
    render(
      <RegistrationPage
        systemInfo={{ os: 'windows', arch: 'x86_64', supported: true, hostname: 'win-box', webview2Available: true }}
        onRegistered={() => {}}
      />
    );
    expect(screen.getByPlaceholderText('Paste enrollment code from web console...')).toBeInTheDocument();
    expect(screen.getByText('Claim Enrollment Code')).toBeInTheDocument();
    expect(screen.queryByText('Continue with Google')).not.toBeInTheDocument();
  });

  it('forwards enrollment code over IPC and surfaces agent failure cleanly', async () => {
    mocks.invokeHostIpc.mockResolvedValueOnce({
      ok: false,
      operation: 'claim_enrollment',
      error: 'ENROLLMENT_EXPIRED',
    });

    const onRegistered = vi.fn();
    render(
      <RegistrationPage
        systemInfo={{ os: 'windows', arch: 'x86_64', supported: true, hostname: 'win-box', webview2Available: true }}
        onRegistered={onRegistered}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Paste enrollment code from web console...'), {
      target: { value: 'eyJ2IjoxfQ' },
    });
    fireEvent.click(screen.getByText('Claim Enrollment Code'));

    await waitFor(() => expect(screen.getByText(/ENROLLMENT_EXPIRED/i)).toBeInTheDocument());
    expect(onRegistered).not.toHaveBeenCalled();
  });
});
