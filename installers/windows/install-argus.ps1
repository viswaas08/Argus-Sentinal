<#
.SYNOPSIS
  Installs the Argus Sentinel Host Service on Windows 10/11/Server.
  Supports both bundled local binary (-LocalBinaryPath) and checksum-verified remote release (-ReleaseUrl).
#>
[CmdletBinding()]
param(
  [string]$LocalBinaryPath = "",
  [string]$EnrollmentCode = "",
  [string]$ReleaseUrl = "",
  [string]$ExpectedSha256 = "",
  [string]$InstallDir = "$env:ProgramFiles\ArgusSentinel",
  [string]$Profile = "standard"
)

$ErrorActionPreference = "Stop"

if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Administrator privileges are required to install the Argus Host Agent service."
}

$os = Get-CimInstance Win32_OperatingSystem
Write-Host "Detected OS: $($os.Caption) ($($os.Version))"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$programDataDir = Join-Path $env:ProgramData "ArgusSentinel"
New-Item -ItemType Directory -Force -Path $programDataDir | Out-Null

$exePath = Join-Path $InstallDir "argus-agent.exe"

# Stop existing service if upgrading, preserving machine credentials & SQLite queue
if (Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue) {
  Stop-Service -Name "ArgusHostAgent" -Force -ErrorAction SilentlyContinue
}

if (-not $LocalBinaryPath) {
  $bundledCandidate = Join-Path $PSScriptRoot "argus-agent.exe"
  if (Test-Path $bundledCandidate) {
    $LocalBinaryPath = $bundledCandidate
  }
}

if ($LocalBinaryPath -and (Test-Path $LocalBinaryPath)) {
  Write-Host "Installing bundled Host Service binary from $LocalBinaryPath..."
  Copy-Item -Path $LocalBinaryPath -Destination $exePath -Force
} elseif ($ReleaseUrl -and $ExpectedSha256) {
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
} else {
  throw "Provide -LocalBinaryPath (bundled) or -ReleaseUrl and -ExpectedSha256."
}

if (-not (Test-Path $exePath)) {
  throw "argus-agent.exe not found in $InstallDir after installation."
}

if ($EnrollmentCode) {
  Write-Host "Enrolling host agent with profile '$Profile'..."
  & $exePath --enroll $EnrollmentCode --profile $Profile
  if ($LASTEXITCODE -ne 0) {
    throw "Agent enrollment failed with exit code $LASTEXITCODE"
  }
}

if (-not (Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue)) {
  sc.exe create ArgusHostAgent binPath= "`"$exePath`" --service-run" start= auto obj= "NT AUTHORITY\LocalService" DisplayName= "Argus Sentinel Host Agent" | Out-Null
  sc.exe description ArgusHostAgent "Argus Sentinel monitoring and authorized recovery agent" | Out-Null
} else {
  sc.exe config ArgusHostAgent binPath= "`"$exePath`" --service-run" | Out-Null
}

sc.exe start ArgusHostAgent | Out-Null
Start-Sleep -Seconds 3
$svc = Get-Service -Name "ArgusHostAgent"
if ($svc.Status -ne "Running") {
  throw "ArgusHostAgent service failed to stay running (status: $($svc.Status))."
}

Write-Host "Argus Sentinel Host Service installed and running."
