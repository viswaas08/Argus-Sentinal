<#
.SYNOPSIS
  Create a clean source archive excluding node_modules, .venv, dist, target, and local .env files.
#>
param(
  [string]$OutPath = "Argus-Sentinel-clean-source.zip"
)
$ErrorActionPreference = "Stop"
git archive --format=zip --output="$OutPath" HEAD
Write-Host "Clean source archive written to $OutPath"
