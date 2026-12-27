$ErrorActionPreference = "SilentlyContinue"

# Resolve actual installed service binary path before deleting service
$qcOut = (& sc.exe qc ArgusHostAgent 2>$null | Out-String)
$serviceExe = ""
foreach ($line in ($qcOut -split "`r?`n")) {
  if ($line -match 'BINARY_PATH_NAME\s*:\s*"?([^"]+?argus-agent\.exe)') {
    $serviceExe = $matches[1].Trim()
    break
  }
}

sc.exe stop ArgusHostAgent | Out-Null
Start-Sleep -Seconds 2
sc.exe delete ArgusHostAgent | Out-Null

foreach ($helper in @(
  "C:\Program Files\Argus Sentinel\resources\argus-helper.exe",
  "C:\Program Files\Argus Sentinel\argus-helper.exe",
  (Join-Path $PSScriptRoot "argus-helper.exe")
)) {
  if (Test-Path $helper) { & $helper revoke-all | Out-Null }
}

if ($serviceExe -and (Test-Path $serviceExe)) {
  Remove-Item $serviceExe -Force
}
Remove-Item "C:\Program Files\ArgusSentinel\argus-agent.exe" -Force
Remove-Item "C:\Program Files\Argus Sentinel\argus-agent.exe" -Force
Write-Output "ArgusHostAgent service and binaries removed. Logs/queue in C:\ProgramData\ArgusSentinel preserved unless removed."
