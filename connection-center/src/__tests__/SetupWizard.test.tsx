import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SetupWizardPage } from '../pages/SetupWizardPage';

describe('Mandatory Setup Wizard', () => {
  it('blocks verification until system compatibility and IPC handshake succeed', async () => {
    const onVerified = vi.fn();
    render(<SetupWizardPage onServiceVerified={onVerified} />);

    fireEvent.click(screen.getByText('Check System Compatibility'));
    await waitFor(() => expect(screen.getByText('System Compatibility')).toBeInTheDocument());
    expect(onVerified).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Continue to Service Installation'));
    await waitFor(() =>
      expect(screen.getByText('Install Argus Host Monitoring Service')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByText('Install & Verify Host Service'));
    await waitFor(() => expect(screen.getByText('Host Service Verified')).toBeInTheDocument());
    expect(onVerified).toHaveBeenCalledTimes(1);
  });
});
