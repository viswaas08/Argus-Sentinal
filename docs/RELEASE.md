# Argus Sentinel Release Procedure

## CI vs. Release Workflow Separation
- **CI (`.github/workflows/ci.yml`)**: Runs on every `push` to `main` and every `pull_request` to `main`. Executes Python tests (`pytest`), frontend tests & builds (`frontend` and `connection-center`), and static syntax/YAML validation. It does **not** run PyInstaller or Tauri desktop packaging.
- **Release (`.github/workflows/release.yml`)**: Runs **only** when a `v*` version tag is pushed or via manual `workflow_dispatch`. GitHub Releases are published **only** on `v*` tag refs (`startsWith(github.ref, 'refs/tags/v')`).

## Creating a Release
Only create a version tag after CI passes on `main` and the code is ready for release:

```bash
git add .
git commit -m "Prepare Argus Sentinel release"
git push origin main

git tag v1.0.0
git push origin v1.0.0
```

### Expected Behavior
1. `git push origin main` runs **Argus Sentinel CI** (tests and validation only).
2. `git push origin v1.0.0` triggers **Argus Sentinel Release** (`windows-x64` + `ubuntu-x64` PyInstaller & Tauri builds), generates `SHA256SUMS.txt`, uploads artifacts, and publishes the GitHub Release.

### Publishing Subsequent Patch Releases
```bash
git tag v1.0.1
git push origin v1.0.1
```
