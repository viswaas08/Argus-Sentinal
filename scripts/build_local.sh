#!/usr/bin/env bash
set -euo pipefail

python3 scripts/sync_version.py --check
python3 scripts/validate_firebase_env.py --app-dir connection-center

npm ci --prefix connection-center
npm test --prefix connection-center
npm run build --prefix connection-center
python3 scripts/validate_firebase_env.py --app-dir connection-center --check-dist

pyinstaller --clean --noconfirm installers/linux/argus_agent_linux.spec
./dist/argus-agent --version
./dist/argus-agent --health >/dev/null
cp -f ./dist/argus-agent ./src-tauri/resources/argus-agent
chmod +x ./src-tauri/resources/argus-agent

python3 scripts/validate_tauri_resources.py --require-binary
npx --yes @tauri-apps/cli@^2 build
