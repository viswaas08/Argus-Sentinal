# Deployment Guide (Firebase Spark + Always-On Python Runtime)

## 1. Frontend & Firebase (Spark Baseline)
1. Configure `frontend/.env` from `frontend/.env.example`.
2. Build the production frontend:
   ```bash
   cd frontend
   npm install
   npm run build
   ```
3. Deploy Firestore Security Rules, Indexes, and Hosting:
   ```bash
   cd firebase
   firebase deploy --only firestore:rules,firestore:indexes,hosting
   ```

## 2. Always-On Python AI Runtime (`argus_runtime`)
Run `argus_runtime` on a dedicated, always-on Windows or Linux machine (Firebase Spark does not execute persistent Python workers).
Set `GEMINI_API_KEY` only in the `argus_runtime` environment if Gemini investigation summaries are desired.

## 3. Host Agents
Install the **Argus Sentinel Connection Center** desktop application (`Argus-Sentinel-Desktop-Setup-*-windows-x64.exe` or Linux `.deb`/`.rpm`/`.AppImage`), which bundles the Host Agent and automatically registers the service. For headless deployments, use `install-argus.ps1` (Windows) or `install-argus.sh` (Linux). No Docker or Kubernetes is required.
