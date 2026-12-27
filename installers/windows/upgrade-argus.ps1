param([Parameter(Mandatory=$true)][string]$NewAgentExe)
$ErrorActionPreference = "Stop"
$target = "C:\Program Files\Argus Sentinel\argus-agent.exe"
$backup = "C:\Program Files\Argus Sentinel\argus-agent.exe.bak"
sc.exe stop ArgusHostAgent | Out-Null
Start-Sleep -Seconds 2
if (Test-Path $target) { Copy-Item $target $backup -Force }
Copy-Item $NewAgentExe $target -Force
& $target --health | Out-Null
if ($LASTEXITCODE -ne 0) {
  if (Test-Path $backup) { Copy-Item $backup $target -Force }
  sc.exe start ArgusHostAgent | Out-Null
  throw "Upgrade health check failed; rolled back."
}
sc.exe start ArgusHostAgent | Out-Null
Write-Output "Upgrade completed and ArgusHostAgent started."
