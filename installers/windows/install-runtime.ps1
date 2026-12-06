param(
    [string]$RuntimeDir = "C:\Program Files\Argus Sentinel\Runtime",
    [string]$DataDir = "C:\ProgramData\ArgusSentinel\Runtime",
    [string]$PythonExe = "python",
    [switch]$EnrollStdin
)

$ErrorActionPreference = "Stop"

foreach ($sub in @("config", "logs", "state", "queue", "models")) {
    New-Item -ItemType Directory -Force -Path (Join-Path $DataDir $sub) | Out-Null
}
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

$serviceName = "ArgusRuntime"
$displayName = "Argus Sentinel Local Runtime"

if ($EnrollStdin) {
    $enrollmentJson = [Console]::In.ReadToEnd()
    if (-not [string]::IsNullOrWhiteSpace($enrollmentJson)) {
        $enrollmentJson | & $PythonExe -m argus_runtime.service_runner --enroll-stdin
        if ($LASTEXITCODE -ne 0) {
            throw "Runtime enrollment failed with exit code $LASTEXITCODE"
        }
    }
}

$binPath = "`"$PythonExe`" -m argus_runtime.service_runner --service-run --host 127.0.0.1 --port 8787"
$existing = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($null -eq $existing) {
    sc.exe create $serviceName binPath= $binPath start= delayed-auto DisplayName= $displayName obj= "NT AUTHORITY\LocalService" | Out-Null
    sc.exe failure $serviceName reset= 86400 actions= restart/5000/restart/15000/restart/30000 | Out-Null
} else {
    sc.exe config $serviceName binPath= $binPath start= delayed-auto DisplayName= $displayName obj= "NT AUTHORITY\LocalService" | Out-Null
}

Write-Host "ArgusRuntime configured at $DataDir (service=$serviceName)."
