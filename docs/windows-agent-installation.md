# Windows Host Agent Installation

## Recommended: Desktop Application Installer

Install **Argus Sentinel Connection Center** using the official Windows installer (`Argus-Sentinel-Desktop-Setup-<version>-windows-x64.exe`, or optional `Argus-Sentinel-Desktop-Setup-<version>-windows-x64.msi`).

The desktop application bundles `argus-agent.exe` and `installers/windows/install-argus.ps1` and automatically installs and verifies the `ArgusHostAgent` Windows Service (`NT AUTHORITY\LocalService`) during the Setup Wizard. No separate agent download is required.

> **WebView2 Prerequisite:** The Tauri NSIS/MSI installer uses the `downloadBootstrapper` WebView2 mode, so initial installation on older Windows systems without Microsoft Edge WebView2 Runtime requires internet access. Offline installation is not bundled by default.

## Headless / Server Installation (PowerShell 5.1)

For headless Windows servers or automated deployments, run the bundled PowerShell installer in an elevated Administrator PowerShell session:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\installers\windows\install-argus.ps1 -LocalBinaryPath .\argus-agent.exe
```

## Local Reproducible Desktop Build

Before running `tauri build` locally, build and copy the Host Agent into `src-tauri/resources/` and verify Firebase client environment configuration (`connection-center/.env` from `connection-center/.env.example`):

```powershell
.\scripts\build_local.ps1
```

To package clean repository source without `node_modules`, `.venv`, `dist`, or local `.env` secrets, use `.\scripts\create_clean_archive.ps1` (`git archive`).

## Verification & Logs

- Service configuration: `sc.exe qc ArgusHostAgent`
- Service state: `sc.exe query ArgusHostAgent`
- Logs: `C:\ProgramData\ArgusSentinel\logs\installer.log`, `host-agent.log`, `ipc.log`, `connection-center.log`
