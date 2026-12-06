<#
.SYNOPSIS
  Uninstalls the Argus Sentinel Host Agent Windows service and files.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = "$env:ProgramFiles\ArgusSentinel"
)

$ErrorActionPreference = "Stop"

if (Get-Service -Name "ArgusHostAgent" -ErrorAction SilentlyContinue) {
  Stop-Service -Name "ArgusHostAgent" -Force -ErrorAction SilentlyContinue
  sc.exe delete ArgusHostAgent | Out-Null
}

if (Test-Path $InstallDir) {
  Remove-Item -Recurse -Force $InstallDir
}

Write-Host "Argus Sentinel Host Agent uninstalled."
