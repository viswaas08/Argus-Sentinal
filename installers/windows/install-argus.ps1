<#
.SYNOPSIS
  Installs and verifies the Argus Sentinel Host Service (ArgusHostAgent) on Windows 10/11/Server.
  Compatible with Windows PowerShell 5.1 and PowerShell 7+.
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
  [string]$ResultJsonPath = "",
  [int]$ServiceStartTimeoutSeconds = 45
)

$ErrorActionPreference = "Stop"
if (-not $CorrelationId) { $CorrelationId = [Guid]::NewGuid().ToString("N").Substring(0, 16) }

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$programDataDir = Join-Path $env:ProgramData "ArgusSentinel"
$logDir = Join-Path $programDataDir "logs"
$installerLog = Join-Path $logDir "installer.log"
$errorsLog = Join-Path $logDir "errors.log"
$exePath = Join-Path $InstallDir "argus-agent.exe"
$currentStage = "init"
$lastStdout = ""
$lastStderr = ""
$lastExitCode = 0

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
    $safeMsg = $Message `
      -replace "(SNT1\.[A-Za-z0-9]+)", "SNT1.[REDACTED]" `
      -replace "(Bearer\s+\S+)", "Bearer [REDACTED]" `
      -replace "(-EnrollmentCode\s+\S+)", "-EnrollmentCode [REDACTED]"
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
    [System.IO.File]::AppendAllText($installerLog, $jsonLine, $utf8NoBom)
    if ($Level -eq "ERROR") {
      [System.IO.File]::AppendAllText($errorsLog, $jsonLine, $utf8NoBom)
    }
  } catch {
    # Do not crash installer if log write fails
  }
}

function Build-ScCreateArgumentLine {
  param(
    [Parameter(Mandatory = $true)][string]$Action,
    [Parameter(Mandatory = $true)][string]$ServiceName,
    [Parameter(Mandatory = $true)][string]$BinaryPath
  )
  # sc.exe requires: binPath= "\"C:\Program Files\...\argus-agent.exe\" --service-run"
  $binPathValue = "`"\`"$BinaryPath\`" --service-run`""
  return "$Action $ServiceName binPath= $binPathValue start= auto obj= `"NT AUTHORITY\LocalService`" DisplayName= `"Argus Sentinel Host Agent`""
}

function Invoke-ScCommand {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ArgumentLine
  )
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "sc.exe"
  $psi.Arguments = $ArgumentLine
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()

  return @{
    ExitCode = $proc.ExitCode
    Stdout   = if ($stdout) { $stdout.Trim() } else { "" }
    Stderr   = if ($stderr) { $stderr.Trim() } else { "" }
    Command  = "sc.exe $ArgumentLine"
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
    stdout             = $lastStdout
    stderr             = $lastStderr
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
      $json = $result | ConvertTo-Json -Depth 4
      [System.IO.File]::WriteAllText($ResultJsonPath, $json, $utf8NoBom)
    } catch {}
  }
  if (-not $Success) {
    # Write to stderr without throwing a terminating PowerShell error so $ExitCode is preserved
    [Console]::Error.WriteLine($Message)
  }
  exit $ExitCode
}

try {
  $currentStage = "elevation_check"
  if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $lastExitCode = 5
    Write-ArgusLog -Level "ERROR" -Action "check_elevation" -Status "failed" -Message "Administrator privileges required" -ErrorCode "5"
    Write-ResultAndExit -ExitCode 5 -Success $false -Stage $currentStage -ErrorCode "5" -Message "Administrator privileges are required." -CorrectiveAction "Accept the UAC Administrator prompt when installing the Host Service."
  }

  $currentStage = "prepare_directories"
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  icacls $InstallDir /grant "NT AUTHORITY\LocalService:(OI)(CI)RX" /T /Q | Out-Null
  New-Item -ItemType Directory -Force -Path $programDataDir | Out-Null
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  icacls $programDataDir /inheritance:r /grant "NT AUTHORITY\SYSTEM:(OI)(CI)F" /grant "BUILTIN\Administrators:(OI)(CI)F" /grant "NT AUTHORITY\LocalService:(OI)(CI)F" /T /Q | Out-Null
  icacls $logDir /grant "NT AUTHORITY\LocalService:(OI)(CI)F" /grant "NT AUTHORITY\INTERACTIVE:(OI)(CI)M" /grant "BUILTIN\Users:(OI)(CI)RX" /T /Q | Out-Null
  Write-ArgusLog -Level "INFO" -Action "prepare_directories" -Status "ok" -Message "Prepared ProgramData directories and least-privilege ACLs"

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
      $lastExitCode = $LASTEXITCODE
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
    $lastExitCode = $LASTEXITCODE
    throw "Installed binary failed --version verification: $installedVer"
  }
  Write-ArgusLog -Level "INFO" -Action "copy_binary" -Status "ok" -Message "Installed $exePath ($installedVer)"

  $currentStage = "register_service"
  $existingSvc = Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue
  $scAction = if (-not $existingSvc) { "create" } else { "config" }
  $scArgs = Build-ScCreateArgumentLine -Action $scAction -ServiceName "ArgusHostAgent" -BinaryPath $exePath
  Write-ArgusLog -Level "DEBUG" -Action "register_service" -Status "running" -Message "Executing: sc.exe $scArgs"
  $res = Invoke-ScCommand -ArgumentLine $scArgs

  $lastStdout = $res.Stdout
  $lastStderr = $res.Stderr
  $lastExitCode = $res.ExitCode
  if ($res.ExitCode -ne 0) {
    throw "sc.exe $scAction failed ($($res.ExitCode)): $($res.Stdout) $($res.Stderr)"
  }

  $null = Invoke-ScCommand -ArgumentLine "description ArgusHostAgent `"Argus Sentinel monitoring and authorized recovery agent`""
  $failRes = Invoke-ScCommand -ArgumentLine "failure ArgusHostAgent reset= 86400 actions= restart/5000/restart/10000/restart/30000"
  if ($failRes.ExitCode -ne 0) {
    Write-ArgusLog -Level "WARNING" -Action "configure_recovery" -Status "warn" -Message "sc.exe failure returned $($failRes.ExitCode): $($failRes.Stdout)"
  }

  $qcRes = Invoke-ScCommand -ArgumentLine "qc ArgusHostAgent"
  $lastStdout = $qcRes.Stdout
  $lastStderr = $qcRes.Stderr
  $lastExitCode = $qcRes.ExitCode
  if ($qcRes.ExitCode -ne 0 -or $qcRes.Stdout -notmatch "argus-agent\.exe" -or $qcRes.Stdout -notmatch "--service-run" -or $qcRes.Stdout -notmatch "LocalService" -or $qcRes.Stdout -notmatch "AUTO_START") {
    throw "SCM verification failed for ArgusHostAgent: $($qcRes.Stdout)"
  }
  Write-ArgusLog -Level "INFO" -Action "register_service" -Status "ok" -Message "Verified ArgusHostAgent in Windows SCM"

  $currentStage = "start_service"
  $startRes = Invoke-ScCommand -ArgumentLine "start ArgusHostAgent"
  $lastStdout = $startRes.Stdout
  $lastStderr = $startRes.Stderr
  $lastExitCode = $startRes.ExitCode
  if ($startRes.ExitCode -ne 0 -and $startRes.ExitCode -ne 1056) {
    throw "sc.exe start failed ($($startRes.ExitCode)): $($startRes.Stdout) $($startRes.Stderr)"
  }

  $timeoutSec = [Math]::Min([Math]::Max($ServiceStartTimeoutSeconds, 15), 120)
  $running = $false
  $svc = $null
  for ($i = 0; $i -lt $timeoutSec; $i++) {
    Start-Sleep -Seconds 1
    $svc = Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
      $running = $true
      break
    }
  }
  if (-not $running) {
    $stateText = if ($svc) { $svc.Status.ToString() } else { "Missing" }
    $qex = Invoke-ScCommand -ArgumentLine "queryex ArgusHostAgent"
    $scmEvents = ""
    try {
      $evts = Get-WinEvent -FilterHashtable @{ LogName = "System"; ProviderName = "Service Control Manager" } -MaxEvents 5 -ErrorAction SilentlyContinue
      if ($evts) {
        $scmEvents = ($evts | ForEach-Object { "$($_.TimeCreated): $($_.Id) $($_.Message)" }) -join " | "
      }
    } catch {}
    $lastStdout = "$($qex.Stdout) $scmEvents".Trim()
    throw "ArgusHostAgent did not reach Running state within ${timeoutSec}s (state=$stateText): $lastStdout"
  }

  Write-ArgusLog -Level "INFO" -Action "start_service" -Status "ok" -Message "ArgusHostAgent service is Running"
  Write-ResultAndExit -ExitCode 0 -Success $true -Stage "completed" -ErrorCode "0" -Message "ArgusHostAgent installed and running" -ActualBinaryPath $exePath -ServiceRegistered $true -ServiceRunning $true
} catch {
  $errMsg = $_.Exception.Message
  $rawCode = if ($lastExitCode -ne 0) { $lastExitCode } elseif ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { $LASTEXITCODE } else { 1 }
  $exitInt = 1
  if ([int]::TryParse("$rawCode", [ref]$exitInt) -and $exitInt -eq 0) { $exitInt = 1 }
  $errCode = "$exitInt"
  Write-ArgusLog -Level "ERROR" -Action $currentStage -Status "failed" -Message $errMsg -ErrorCode $errCode
  $svcExists = $false
  $svcRunning = $false
  try {
    $svcObj = Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue
    $svcExists = [bool]$svcObj
    $svcRunning = $svcExists -and ($svcObj.Status -eq "Running")
  } catch {}
  $actualBinPath = ""
  try {
    if (Test-Path $exePath) { $actualBinPath = $exePath }
  } catch {}
  Write-ResultAndExit -ExitCode $exitInt -Success $false -Stage $currentStage -ErrorCode $errCode -Message $errMsg -ActualBinaryPath $actualBinPath -ServiceRegistered $svcExists -ServiceRunning $svcRunning -CorrectiveAction "Inspect $installerLog (stage=$currentStage, code=$errCode) and retry installation."
}
