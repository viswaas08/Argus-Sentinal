$ErrorActionPreference = "Stop"
sc.exe stop ArgusHostAgent | Out-Null
Start-Sleep -Seconds 2
sc.exe delete ArgusHostAgent | Out-Null
$helper = "C:\Program Files\Argus Sentinel\argus-helper.exe"
if (Test-Path $helper) { & $helper revoke-all | Out-Null }
Remove-Item "C:\Program Files\Argus Sentinel\argus-agent.exe" -Force -ErrorAction SilentlyContinue
Write-Output "ArgusHostAgent uninstalled. Logs/queue in C:\ProgramData\ArgusSentinel preserved unless removed."
