<#
.SYNOPSIS
  Installs and enrolls the Argus Sentinel Host Agent on Windows 10/11/Server.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$EnrollmentCode,

  [Parameter(Mandatory = $true)]
  [string]$ReleaseUrl,

  [Parameter(Mandatory = $true)]
  [string]$ExpectedSha256,

  [string]$InstallDir = "$env:ProgramFiles\ArgusSentinel",
  [string]$Profile = "standard"
)

$ErrorActionPreference = "Stop"

# Verify Windows OS & Administrator privileges
if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Administrator privileges are required to install the Argus Host Agent service."
}

$os = Get-CimInstance Win32_OperatingSystem
Write-Host "Detected OS: $($os.Caption) ($($os.Version))"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$archivePath = Join-Path $env:TEMP "argus-agent-win64.zip"

Write-Host "Downloading release from $ReleaseUrl..."
Invoke-WebRequest -Uri $ReleaseUrl -OutFile $archivePath -UseBasicParsing

$actualHash = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualHash -ne $ExpectedSha256.ToLowerInvariant()) {
  Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
  throw "Checksum verification failed! Expected $ExpectedSha256, got $actualHash"
}

Expand-Archive -Path $archivePath -DestinationPath $InstallDir -Force
Remove-Item -Force $archivePath -ErrorAction SilentlyContinue

$exePath = Join-Path $InstallDir "argus-agent.exe"
if (-not (Test-Path $exePath)) {
  throw "argus-agent.exe not found in $InstallDir after extraction."
}

Write-Host "Enrolling host agent with profile '$Profile'..."
& $exePath --enroll $EnrollmentCode --profile $Profile
if ($LASTEXITCODE -ne 0) {
  throw "Agent enrollment failed with exit code $LASTEXITCODE"
}

# Install Windows Service with least-privilege LocalService account
sc.exe create ArgusHostAgent binPath= "`"$exePath`"" start= auto obj= "NT AUTHORITY\LocalService" DisplayName= "Argus Sentinel Host Agent" | Out-Null
sc.exe description ArgusHostAgent "Argus Sentinel monitoring and authorized recovery agent" | Out-Null
sc.exe start ArgusHostAgent | Out-Null

Write-Host "ArgusHostAgent service started. Verifying initial heartbeat..."
Start-Sleep -Seconds 3
$svc = Get-Service -Name "ArgusHostAgent"
if ($svc.Status -ne "Running") {
  throw "ArgusHostAgent service failed to stay running (status: $($svc.Status))."
}

Write-Host "Argus Sentinel Host Agent installed and verified successfully."
