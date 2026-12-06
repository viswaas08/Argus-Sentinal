# Firebase Setup Guide

## Spark Baseline Architecture
Argus Sentinel uses **Firebase Authentication**, **Cloud Firestore**, and **Firebase Hosting** on the **Spark** plan. No Cloud Functions, Cloud Run, or Blaze billing upgrade is required for the baseline deployment.

## Configuration Steps
1. Create a Firebase project in the Firebase Console.
2. Enable **Email/Password** and **Anonymous** (for restricted machine enrollment binding) sign-in providers in Firebase Authentication.
3. Create a Cloud Firestore database in production mode.
4. Copy `frontend/.env.example` to `frontend/.env` and populate your Firebase Web App credentials (`VITE_FIREBASE_*`).
5. Deploy rules and indexes from `firebase/`:
   ```bash
   cd firebase
   firebase deploy --only firestore:rules,firestore:indexes
   ```
6. Provision a platform developer admin in `platform_admins/{uid}` with `{ "active": true, "email": "...", "createdAt": "..." }` via the Firebase Console or a trusted local Admin SDK script.
