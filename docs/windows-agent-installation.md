# Windows Host Agent Installation

## Supported Platforms
- Windows 10, Windows 11, and compatible Windows Server releases.

## Option 1: Graphical EXE Installer (`ArgusAgentSetup.exe`)
1. Build the binary with PyInstaller (`pyinstaller installers/windows/argus_agent.spec`) and package with Inno Setup (`iscc installers/windows/ArgusAgentSetup.iss`).
2. Run `ArgusAgentSetup.exe`, select monitoring profile, and enter the single-use enrollment code from **Organization -> Agents -> Add Agent**.

## Option 2: PowerShell Installer (`install-argus.ps1`)
Download and verify checksums before running (never pipe remote scripts into `Invoke-Expression`):
```powershell
.\installers\windows\install-argus.ps1 `
  -EnrollmentCode "SNT1..." `
  -ReleaseUrl "https://YOUR-CONFIGURED-DOMAIN/releases/argus-agent-win64.zip" `
  -ExpectedSha256 "<published-sha256>"
```
The service runs under `NT AUTHORITY\LocalService` (least privilege).
