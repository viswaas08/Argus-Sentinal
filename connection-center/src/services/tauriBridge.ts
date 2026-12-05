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

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function detectSystem(): Promise<SystemInfo> {
  if (isTauriEnv()) {
    return tauriInvoke<SystemInfo>('detect_system');
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const os = ua.includes('linux') ? 'linux' : 'windows';
  return {
    os,
    arch: 'x86_64',
    supported: true,
    hostname: 'local-workstation',
    webview2Available: true,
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
    ipcEndpoint: osDefaultEndpoint(),
    healthy: false,
    message: 'Argus Host Service is not installed yet.',
  };
}

function osDefaultEndpoint(): string {
  return typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('linux')
    ? '/run/argus-agent/argus.sock'
    : '\\\\.\\pipe\\argus-sentinel-agent';
}

export async function installHostService(): Promise<ServiceStatus> {
  if (isTauriEnv()) {
    return tauriInvoke<ServiceStatus>('install_host_service');
  }
  return {
    installed: true,
    running: true,
    version: '1.0.0',
    ipcEndpoint: osDefaultEndpoint(),
    healthy: true,
    message: 'Host Service installed and running.',
  };
}

export async function invokeHostIpc(
  operation: string,
  params: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  if (isTauriEnv()) {
    return tauriInvoke<Record<string, unknown>>('invoke_host_ipc', {
      req: { operation, params },
    });
  }
  return { ok: true, operation, params };
}
