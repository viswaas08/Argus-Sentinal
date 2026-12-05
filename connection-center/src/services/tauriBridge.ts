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

export function isTauriEnv(): boolean {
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

export async function invokeHostIpc(
  operation: string,
  params: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  if (!isTauriEnv()) {
    return {
      ok: false,
      operation,
      error: 'UNAVAILABLE: Connection Center desktop runtime is required for local IPC.',
    };
  }
  return tauriInvoke<Record<string, unknown>>('invoke_host_ipc', {
    req: { operation, params },
  });
}
