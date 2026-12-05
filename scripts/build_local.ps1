<#
.SYNOPSIS
  Reproducible local Windows build script for Argus Sentinel Connection Center + bundled Host Agent.
#>
$ErrorActionPreference = "Stop"

python scripts/sync_version.py --check
python scripts/validate_firebase_env.py --app-dir connection-center

npm ci --prefix connection-center
npm test --prefix connection-center
npm run build --prefix connection-center
python scripts/validate_firebase_env.py --app-dir connection-center --check-dist

pyinstaller --clean --noconfirm installers/windows/argus_agent.spec
.\dist\argus-agent.exe --version
.\dist\argus-agent.exe --health | Out-Null
Copy-Item -Path .\dist\argus-agent.exe -Destination .\src-tauri\resources\argus-agent.exe -Force

python scripts/validate_tauri_resources.py --require-binary
npx --yes @tauri-apps/cli@^2 build
