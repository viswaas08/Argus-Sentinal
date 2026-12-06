param(
    [switch]$PurgeData
)

$ErrorActionPreference = "Stop"
$serviceName = "ArgusRuntime"
$existing = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($null -ne $existing) {
    if ($existing.Status -ne "Stopped") {
        Stop-Service -Name $serviceName -Force -ErrorAction SilentlyContinue
    }
    sc.exe delete $serviceName | Out-Null
}

if ($PurgeData -and (Test-Path "C:\ProgramData\ArgusSentinel\Runtime")) {
    Remove-Item -Recurse -Force "C:\ProgramData\ArgusSentinel\Runtime"
}

Write-Host "ArgusRuntime service removed."
