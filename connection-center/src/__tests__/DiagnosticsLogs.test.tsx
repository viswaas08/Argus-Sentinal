import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DiagnosticsLogsPage } from '../pages/DiagnosticsLogsPage';
import { SetupWizardPage } from '../pages/SetupWizardPage';

vi.mock('../services/tauriBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/tauriBridge')>();
  return {
    ...actual,
    getLogConfig: vi.fn(async () => ({
      enabled: true,
      level: 'INFO',
      logDir: 'C:\\ProgramData\\ArgusSentinel\\logs',
    })),
    setLogConfig: vi.fn(async (enabled: boolean, level: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR') => ({
      enabled,
      level,
      logDir: 'C:\\ProgramData\\ArgusSentinel\\logs',
    })),
    readLogs: vi.fn(async () => [
      {
        timestamp: '2026-12-05T10:30:00.000Z',
        level: 'ERROR',
        component: 'windows-service-installer',
        action: 'register_service',
        correlationId: 'corr-123',
        status: 'failed',
        message: 'Access is denied',
        errorCode: '5',
      },
    ]),
    exportLogs: vi.fn(async () => 'C:\\ProgramData\\ArgusSentinel\\logs\\exports\\diag.log'),
    clearLogs: vi.fn(async () => {}),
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
      message: 'ArgusHostAgent Windows Service is not installed',
    })),
    installHostService: vi.fn(async () => {
      throw new Error(
        JSON.stringify({
          failedStage: 'register_service',
          windowsErrorCode: '5',
          powershellExitCode: 5,
          expectedPath: 'C:\\Program Files\\ArgusSentinel\\argus-agent.exe',
          serviceRegistered: false,
          serviceRunning: false,
          logFile: 'C:\\ProgramData\\ArgusSentinel\\logs\\installer.log',
          message: 'Administrator elevation denied',
          correctiveAction: 'Click Retry Installation and accept UAC.',
        })
      );
    }),
  };
});

describe('Diagnostics & Logs Page and Setup Failure Diagnostics', () => {
  it('renders logs, level selector, export, and clear confirmation', async () => {
    render(<DiagnosticsLogsPage serviceStatus={null} />);
    await waitFor(() => expect(screen.getByText('Access is denied')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Export Logs'));
    await waitFor(() => expect(screen.getByText(/exported/i)).toBeInTheDocument());

    fireEvent.click(screen.getByText('Clear Logs'));
    expect(screen.getByText('Confirm Clear All Logs')).toBeInTheDocument();
  });

  it('displays structured diagnostics and Retry Installation when service install fails', async () => {
    render(<SetupWizardPage onServiceVerified={() => {}} />);
    fireEvent.click(screen.getByText('Check System Compatibility'));
    await waitFor(() => expect(screen.getByText('Continue to Service Installation')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Continue to Service Installation'));
    await waitFor(() => expect(screen.getByText('Install & Verify Host Service')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Install & Verify Host Service'));
    await waitFor(() => expect(screen.getByText('Administrator elevation denied')).toBeInTheDocument());
    expect(screen.getByText('register_service')).toBeInTheDocument();
    expect(screen.getByText('Retry Installation')).toBeInTheDocument();
  });
});
