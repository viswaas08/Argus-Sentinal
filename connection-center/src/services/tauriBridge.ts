export interface SystemInfo {
  os: string;
  arch: string;
  supported: boolean;
  hostname: string;
  webview2Available: boolean;
}

export interface ServiceStatus {
  installed: boolean;
  running: boolean;
  version: string;
  ipcEndpoint: string;
  healthy: boolean;
  message: string;
}

export interface InstallDiagnostics {
  failedStage?: string;
  windowsErrorCode?: string;
  powershellExitCode?: number | null;
  stdout?: string;
  stderr?: string;
  expectedPath?: string;
  actualPath?: string;
  serviceRegistered?: boolean;
  serviceRunning?: boolean;
  logFile?: string;
  message: string;
  correctiveAction?: string;
}

export interface LogConfig {
  enabled: boolean;
  level: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';
  logDir: string;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  component: string;
  action: string;
  correlationId: string;
  status: string;
  durationMs?: number;
  message: string;
  errorCode?: string;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function parseInstallError(err: unknown): InstallDiagnostics {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as InstallDiagnostics;
    if (parsed && parsed.message) return parsed;
  } catch {
    // Not structured JSON
  }
  return { message: raw };
}

export async function detectSystem(): Promise<SystemInfo> {
  if (isTauriEnv()) {
    return tauriInvoke<SystemInfo>('detect_system');
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const os = ua.includes('linux') ? 'linux' : 'windows';
  return {
    os,
    arch: 'unknown',
    supported: false,
    hostname: 'browser-preview',
    webview2Available: false,
  };
}

export async function checkHostService(): Promise<ServiceStatus> {
  if (isTauriEnv()) {
    return tauriInvoke<ServiceStatus>('check_host_service');
  }
  return {
    installed: false,
    running: false,
    version: '',
    ipcEndpoint: '',
    healthy: false,
    message: 'Connection Center desktop runtime is required to inspect the Host Service.',
  };
}

export async function installHostService(): Promise<ServiceStatus> {
  if (!isTauriEnv()) {
    throw new Error(
      'UNAVAILABLE: Connection Center desktop application is required to install the Host Service.'
    );
  }
  return tauriInvoke<ServiceStatus>('install_host_service');
}

export interface HostIpcResponse {
  ok?: boolean;
  operation?: string;
  data?: Record<string, unknown>;
  error?: string;
  [key: string]: unknown;
}

export async function invokeHostIpc(
  operation: string,
  params: Record<string, unknown> = {}
): Promise<HostIpcResponse> {
  if (!isTauriEnv()) {
    return {
      ok: false,
      operation,
      error: 'UNAVAILABLE: Connection Center desktop runtime is required for local IPC.',
    };
  }
  return tauriInvoke<HostIpcResponse>('invoke_host_ipc', {
    req: { operation, params },
  });
}

export async function getLogConfig(): Promise<LogConfig> {
  if (!isTauriEnv()) {
    return { enabled: true, level: 'INFO', logDir: 'C:\\ProgramData\\ArgusSentinel\\logs' };
  }
  return tauriInvoke<LogConfig>('get_log_config');
}

export async function setLogConfig(enabled: boolean, level: LogConfig['level']): Promise<LogConfig> {
  if (!isTauriEnv()) {
    throw new Error('UNAVAILABLE: Connection Center desktop runtime is required.');
  }
  return tauriInvoke<LogConfig>('set_log_config', { enabled, level });
}

export async function readLogs(
  stream: string,
  minLevel?: string,
  search?: string,
  limit: number = 200
): Promise<LogEntry[]> {
  if (!isTauriEnv()) return [];
  return tauriInvoke<LogEntry[]>('read_logs', {
    stream,
    minLevel: minLevel || null,
    search: search || null,
    limit,
  });
}

export async function exportLogs(): Promise<string> {
  if (!isTauriEnv()) {
    throw new Error('UNAVAILABLE: Connection Center desktop runtime is required.');
  }
  return tauriInvoke<string>('export_logs');
}

export async function clearLogs(): Promise<void> {
  if (!isTauriEnv()) {
    throw new Error('UNAVAILABLE: Connection Center desktop runtime is required.');
  }
  await tauriInvoke<void>('clear_logs');
}
