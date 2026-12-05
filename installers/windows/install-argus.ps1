<#
.SYNOPSIS
  Installs and verifies the Argus Sentinel Host Service (ArgusHostAgent) on Windows 10/11/Server.
#>
[CmdletBinding()]
param(
  [string]$LocalBinaryPath = "",
  [string]$EnrollmentCode = "",
  [string]$ReleaseUrl = "",
  [string]$ExpectedSha256 = "",
  [string]$InstallDir = "$env:ProgramFiles\ArgusSentinel",
  [string]$Profile = "standard",
  [string]$CorrelationId = "",
  [string]$ResultJsonPath = ""
)

$ErrorActionPreference = "Stop"
if (-not $CorrelationId) { $CorrelationId = [Guid]::NewGuid().ToString("N").Substring(0, 16) }

$programDataDir = Join-Path $env:ProgramData "ArgusSentinel"
$logDir = Join-Path $programDataDir "logs"
$installerLog = Join-Path $logDir "installer.log"
$errorsLog = Join-Path $logDir "errors.log"
$exePath = Join-Path $InstallDir "argus-agent.exe"
$currentStage = "init"

function Write-ArgusLog {
  param(
    [string]$Level,
    [string]$Action,
    [string]$Status,
    [string]$Message,
    [string]$ErrorCode = ""
  )
  try {
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $safeMsg = $Message -replace "(SNT1\.[A-Za-z0-9]+)", "SNT1.[REDACTED]" -replace "(Bearer\s+\S+)", "Bearer [REDACTED]"
    $entry = @{
      timestamp     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
      level         = $Level
      component     = "windows-service-installer"
      action        = $Action
      correlationId = $CorrelationId
      status        = $Status
      message       = $safeMsg
    }
    if ($ErrorCode) { $entry["errorCode"] = $ErrorCode }
    $jsonLine = ($entry | ConvertTo-Json -Compress) + "`n"
    Add-Content -Path $installerLog -Value $jsonLine -Encoding UTF8
    if ($Level -eq "ERROR") {
      Add-Content -Path $errorsLog -Value $jsonLine -Encoding UTF8
    }
  } catch {
    # Do not crash installer if log write fails
  }
}

function Write-ResultAndExit {
  param(
    [int]$ExitCode,
    [bool]$Success,
    [string]$Stage,
    [string]$ErrorCode,
    [string]$Message,
    [string]$ActualBinaryPath = "",
    [bool]$ServiceRegistered = $false,
    [bool]$ServiceRunning = $false,
    [string]$CorrectiveAction = ""
  )
  $result = @{
    ok                 = $Success
    correlationId      = $CorrelationId
    failedStage        = if ($Success) { "" } else { $Stage }
    windowsErrorCode   = $ErrorCode
    powershellExitCode = $ExitCode
    expectedPath       = $exePath
    actualPath         = $ActualBinaryPath
    serviceRegistered  = $ServiceRegistered
    serviceRunning     = $ServiceRunning
    logFile            = $installerLog
    message            = $Message
    correctiveAction   = $CorrectiveAction
  }
  if ($ResultJsonPath) {
    try {
      $result | ConvertTo-Json -Depth 4 | Set-Content -Path $ResultJsonPath -Encoding UTF8
    } catch {}
  }
  if (-not $Success) {
    Write-Error $Message
  }
  exit $ExitCode
}

try {
  $currentStage = "elevation_check"
  if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-ArgusLog -Level "ERROR" -Action "check_elevation" -Status "failed" -Message "Administrator privileges required" -ErrorCode "5"
    Write-ResultAndExit -ExitCode 5 -Success $false -Stage $currentStage -ErrorCode "5" -Message "Administrator privileges are required." -CorrectiveAction "Accept the UAC Administrator prompt when installing the Host Service."
  }

  $currentStage = "prepare_directories"
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  New-Item -ItemType Directory -Force -Path $programDataDir | Out-Null
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  # Grant LocalService full access to ProgramData\ArgusSentinel and read access to Users on logs
  icacls $programDataDir /grant "NT AUTHORITY\LocalService:(OI)(CI)F" /T /Q | Out-Null
  icacls $logDir /grant "BUILTIN\Users:(OI)(CI)RX" /T /Q | Out-Null
  Write-ArgusLog -Level "INFO" -Action "prepare_directories" -Status "ok" -Message "Prepared ProgramData directories and ACLs"

  $currentStage = "validate_source_binary"
  if (-not $LocalBinaryPath) {
    $bundledCandidate = Join-Path $PSScriptRoot "argus-agent.exe"
    if (Test-Path $bundledCandidate) { $LocalBinaryPath = $bundledCandidate }
  }

  if ($LocalBinaryPath -and (Test-Path $LocalBinaryPath -PathType Leaf)) {
    $srcItem = Get-Item $LocalBinaryPath
    if ($srcItem.Length -le 0) {
      throw "Bundled argus-agent.exe is 0 bytes at $LocalBinaryPath"
    }
    $verOut = & $LocalBinaryPath --version 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw "Bundled argus-agent.exe failed --version check: $verOut"
    }
    Write-ArgusLog -Level "INFO" -Action "validate_source_binary" -Status "ok" -Message "Validated bundled binary ($verOut, $($srcItem.Length) bytes)"
  } elseif ($ReleaseUrl -and $ExpectedSha256) {
    $archivePath = Join-Path $env:TEMP "argus-agent-win64.zip"
    Invoke-WebRequest -Uri $ReleaseUrl -OutFile $archivePath -UseBasicParsing
    $actualHash = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $ExpectedSha256.ToLowerInvariant()) {
      Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
      throw "Checksum verification failed! Expected $ExpectedSha256, got $actualHash"
    }
    Expand-Archive -Path $archivePath -DestinationPath $InstallDir -Force
    Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
  } else {
    throw "Bundled argus-agent.exe not found at '$LocalBinaryPath' and no ReleaseUrl provided."
  }

  $currentStage = "stop_existing_service"
  if (Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue) {
    Write-ArgusLog -Level "INFO" -Action "stop_existing_service" -Status "ok" -Message "Stopping existing ArgusHostAgent service for upgrade (preserving credentials)"
    Stop-Service -Name "ArgusHostAgent" -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
  }

  $currentStage = "copy_binary"
  if ($LocalBinaryPath -and (Test-Path $LocalBinaryPath -PathType Leaf)) {
    Copy-Item -Path $LocalBinaryPath -Destination $exePath -Force
  }
  if (-not (Test-Path $exePath -PathType Leaf)) {
    throw "argus-agent.exe missing at $exePath after copy"
  }
  $installedVer = & $exePath --version 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Installed binary failed --version verification: $installedVer"
  }
  Write-ArgusLog -Level "INFO" -Action "copy_binary" -Status "ok" -Message "Installed $exePath ($installedVer)"

  $currentStage = "register_service"
  $binPathCmd = "`"$exePath`" --service-run"
  if (-not (Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue)) {
    $createOut = sc.exe create ArgusHostAgent binPath= $binPathCmd start= auto obj= "NT AUTHORITY\LocalService" DisplayName= "Argus Sentinel Host Agent" 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw "sc.exe create failed ($LASTEXITCODE): $createOut"
    }
    sc.exe description ArgusHostAgent "Argus Sentinel monitoring and authorized recovery agent" | Out-Null
  } else {
    $cfgOut = sc.exe config ArgusHostAgent binPath= $binPathCmd start= auto obj= "NT AUTHORITY\LocalService" 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw "sc.exe config failed ($LASTEXITCODE): $cfgOut"
    }
  }
  sc.exe failure ArgusHostAgent reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null

  $qcOut = (sc.exe qc ArgusHostAgent 2>&1) -join "`n"
  if ($LASTEXITCODE -ne 0 -or $qcOut -notmatch "argus-agent\.exe") {
    throw "SCM verification failed for ArgusHostAgent: $qcOut"
  }
  Write-ArgusLog -Level "INFO" -Action "register_service" -Status "ok" -Message "Verified ArgusHostAgent in Windows SCM"

  $currentStage = "start_service"
  $startOut = sc.exe start ArgusHostAgent 2>&1
  if ($LASTEXITCODE -ne 0 -and $startOut -notmatch "1056") {
    throw "sc.exe start failed ($LASTEXITCODE): $startOut"
  }

  $running = $false
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    $svc = Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
      $running = $true
      break
    }
  }
  if (-not $running) {
    $stateText = if ($svc) { $svc.Status.ToString() } else { "Missing" }
    throw "ArgusHostAgent did not reach Running state within 15s (state=$stateText)"
  }

  Write-ArgusLog -Level "INFO" -Action "start_service" -Status "ok" -Message "ArgusHostAgent service is Running"
  Write-ResultAndExit -ExitCode 0 -Success $true -Stage "completed" -ErrorCode "0" -Message "ArgusHostAgent installed and running" -ActualBinaryPath $exePath -ServiceRegistered $true -ServiceRunning $true
} catch {
  $errMsg = $_.Exception.Message
  $errCode = if ($LASTEXITCODE) { "$LASTEXITCODE" } else { "1" }
  Write-ArgusLog -Level "ERROR" -Action $currentStage -Status "failed" -Message $errMsg -ErrorCode $errCode
  $svcExists = [bool](Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue)
  $svcRunning = $svcExists -and ((Get-Service -Name "ArgusHostAgent").Status -eq "Running")
  Write-ResultAndExit -ExitCode ([int]$errCode) -Success $false -Stage $currentStage -ErrorCode $errCode -Message $errMsg -ActualBinaryPath (if (Test-Path $exePath) { $exePath } else { "" }) -ServiceRegistered $svcExists -ServiceRunning $svcRunning -CorrectiveAction "Inspect $installerLog and retry installation as Administrator."
}
