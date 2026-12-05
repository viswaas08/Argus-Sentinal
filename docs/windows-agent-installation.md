# Windows Host Agent Installation

## Recommended: Desktop Application Installer

Install **Argus Sentinel Connection Center** using the official Windows installer (`Argus-Sentinel-Desktop-Setup-x64.exe`, or optional `Argus-Sentinel-Desktop-Setup-x64.msi`).

The desktop application bundles `argus-agent.exe` and `installers/windows/install-argus.ps1` and automatically installs and verifies the `ArgusHostAgent` Windows Service (`NT AUTHORITY\LocalService`) during the Setup Wizard. No separate agent download is required.

## Headless / Server Installation (PowerShell 5.1)

For headless Windows servers or automated deployments, run the bundled PowerShell installer in an elevated Administrator PowerShell session:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\installers\windows\install-argus.ps1 -LocalBinaryPath .\argus-agent.exe
```

If an enterprise enrollment token is provided via automation, enroll separately after service startup or pass `-EnrollmentToken` when prompted.

## Verification & Logs

- Service configuration: `sc.exe qc ArgusHostAgent`
- Service state: `sc.exe query ArgusHostAgent`
- Logs: `C:\ProgramData\ArgusSentinel\logs\installer.log`, `host-agent.log`, `ipc.log`, `connection-center.log`
