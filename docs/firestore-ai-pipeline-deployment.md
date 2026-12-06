# Firestore-Driven Adaption AI & Approved Recovery Deployment

## 1. Environment Variables & Secrets (Never Commit)

Set in `argus_runtime` Cloud Run service (via Google Secret Manager):
- `ADAPTION_API_KEY`: Adaption Labs API key
- `ADAPTION_BASE_URL`: `https://api.prod.adaptionlabs.ai/api/v1`
- `ADAPTION_MODEL`: Model ID returned by `/models`
- `FIREBASE_PROJECT_ID`: `argus-sentinal`
- `ARGUS_WORKER_AUDIENCE`: Cloud Run HTTPS service URL
- `ARGUS_TRIGGER_SERVICE_ACCOUNT`: Service account email used by Cloud Functions v2 OIDC invoker
- `ARGUS_CORS_ORIGIN`: Deployed Firebase Hosting origin (e.g. `https://argus-sentinal.web.app`)

Set in `firebase_functions`:
- `ARGUS_WORKER_URL`: Private Cloud Run URL of `argus_runtime`
- `ARGUS_FUNCTION_REGION`: `us-central1`

## 2. Deploy Firestore Rules, Indexes & Trigger

```bash
firebase deploy --only firestore:rules,firestore:indexes --project argus-sentinal
firebase deploy --only functions:onMetricCreated --project argus-sentinal
```

## 3. Local Development & Emulator Testing

```bash
firebase emulators:start --only firestore,auth,functions
```
