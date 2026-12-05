import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SetupWizardPage } from '../pages/SetupWizardPage';
import * as tauriBridge from '../services/tauriBridge';

vi.mock('../services/tauriBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/tauriBridge')>();
  return {
    ...actual,
    detectSystem: vi.fn(async () => ({
      os: 'windows',
      arch: 'x86_64',
      supported: true,
      hostname: 'win-box',
      webview2Available: true,
    })),
    checkHostService: vi.fn(async () => ({
      installed: false,
      running: false,
      version: '',
      ipcEndpoint: '\\\\.\\pipe\\argus-sentinel-agent',
      healthy: false,
      message: 'Not installed',
    })),
    installHostService: vi.fn(async () => ({
      installed: true,
      running: true,
      version: '1.0.3',
      ipcEndpoint: '\\\\.\\pipe\\argus-sentinel-agent',
      healthy: true,
      message: 'Installed and running',
    })),
    invokeHostIpc: vi.fn(async () => ({ ok: true })),
  };
});

describe('Mandatory Setup Wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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

  it('repair proceeds directly to first-time install when service is absent without failing on IPC', async () => {
    const onVerified = vi.fn();
    render(<SetupWizardPage onServiceVerified={onVerified} />);

    fireEvent.click(screen.getByText('Check System Compatibility'));
    await waitFor(() => expect(screen.getByText('Continue to Service Installation')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Continue to Service Installation'));
    await waitFor(() => expect(screen.getByText('Repair / Rollback')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Repair / Rollback'));
    await waitFor(() => expect(screen.getByText('Host Service Verified')).toBeInTheDocument());
    expect(tauriBridge.invokeHostIpc).not.toHaveBeenCalledWith('request_safe_service_restart', expect.anything());
  });

  it('prevents duplicate concurrent installation attempts', async () => {
    let resolveInstall!: (v: tauriBridge.ServiceStatus) => void;
    vi.mocked(tauriBridge.installHostService).mockImplementationOnce(
      () => new Promise((res) => { resolveInstall = res; })
    );

    render(<SetupWizardPage onServiceVerified={() => {}} />);
    fireEvent.click(screen.getByText('Check System Compatibility'));
    await waitFor(() => expect(screen.getByText('Continue to Service Installation')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Continue to Service Installation'));
    await waitFor(() => expect(screen.getByText('Install & Verify Host Service')).toBeInTheDocument());

    const btn = screen.getByText('Install & Verify Host Service');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(tauriBridge.installHostService).toHaveBeenCalledTimes(1);

    resolveInstall({
      installed: true,
      running: true,
      version: '1.0.3',
      ipcEndpoint: '\\\\.\\pipe\\argus-sentinel-agent',
      healthy: true,
      message: 'Installed',
    });
    await waitFor(() => expect(screen.getByText('Host Service Verified')).toBeInTheDocument());
  });
});
