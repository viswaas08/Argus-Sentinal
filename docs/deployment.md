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
Install the Host Agent on monitored Windows or Ubuntu/Debian hosts using `ArgusAgentSetup.exe`, `install-argus.ps1`, or `install-argus.sh`. No Docker or Kubernetes is required.
