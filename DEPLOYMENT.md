# SystemAtlas AI — Deployment on Google Cloud Run

The app now has **Google sign-in (Firebase Auth) and per-user workspaces**:
each signed-in user gets a private workspace; nobody can see or touch another
user's sources. Production mode requires sign-in on every API route.

> Remaining caveats before treating this as a real product: uploads live on
> the instance's **ephemeral disk** (lost on restart/scale-down — needs GCS),
> there are **no LLM rate limits/quotas** yet (every visitor's Ask Atlas call
> bills your key), and Cloud Run caps HTTP/1 request bodies at **32 MiB**.
> Fine for a review/demo audience; revisit before a broad public launch.

## Firebase Auth setup (one-time, required for production mode)

1. Open https://console.firebase.google.com → **Add project** → select the
   existing GCP project (`systematlas-ai`). Decline Analytics.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.**
3. **Project settings (gear) → General → Your apps → Web app (</>)** →
   register (no hosting needed) → copy the `apiKey` from the config snippet.
4. **Authentication → Settings → Authorized domains** → add your Cloud Run
   domain (e.g. `systematlas-134802582349.us-central1.run.app`).
5. Pass the config to the backend as env vars on deploy:
   `FIREBASE_WEB_API_KEY=<apiKey>` and `FIREBASE_PROJECT_ID=systematlas-ai`.
   (These are public web config values, not secrets — but keep real LLM keys
   in Secret Manager.)

Token verification on the backend uses `firebase-admin`, which needs no
service-account file — on Cloud Run it uses Application Default Credentials
automatically.

## 0. Prerequisites

- `gcloud` CLI authenticated: `gcloud auth login`
- Docker running locally
- A GCP project with billing enabled. Set it once:

```sh
gcloud config set project YOUR_PROJECT_ID
```

**Rotate your API keys first.** If a Gemini/Anthropic key was ever pasted into
a chat, commit, or shared screen, create a fresh key before deploying and
revoke the old one (Google AI Studio → API keys; Anthropic Console → API keys).

## 1. One-time setup: Artifact Registry + Secret Manager

```sh
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# Docker image repository (pick your region, e.g. us-central1)
gcloud artifacts repositories create systematlas \
  --repository-format=docker --location=us-central1

# Let local docker push to it
gcloud auth configure-docker us-central1-docker.pkg.dev

# Store the (freshly rotated) LLM key as a secret — never in the image
printf '%s' 'YOUR_NEW_GEMINI_KEY' | gcloud secrets create gemini-api-key --data-file=-
```

## 2. Build and push the image

From the project root (where the `Dockerfile` is):

```sh
export PROJECT_ID=$(gcloud config get-value project)
export IMAGE=us-central1-docker.pkg.dev/$PROJECT_ID/systematlas/systematlas:v1

docker build -t $IMAGE .
docker push $IMAGE
```

## 3. Deploy to Cloud Run (private by default)

```sh
gcloud run deploy systematlas \
  --image $IMAGE \
  --region us-central1 \
  --memory 1Gi --cpu 1 \
  --timeout 300 \
  --max-instances 2 \
  --no-allow-unauthenticated \
  --set-env-vars SYSTEMATLAS_MODE=production,FIREBASE_PROJECT_ID=systematlas-ai,FIREBASE_WEB_API_KEY=YOUR_FIREBASE_WEB_API_KEY,GEMINI_MODEL=gemini-flash-lite-latest \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest
```

Once Firebase Auth is configured and this revision is live, the service can be
opened to reviewers — app-level sign-in now protects every workspace API:

```sh
gcloud run services add-iam-policy-binding systematlas --region us-central1 \
  --member allUsers --role roles/run.invoker
```

⚠️ Do NOT run that against a revision built before authentication existed —
verify first that opening the URL shows the "Continue with Google" screen and
that `curl $URL/api/sources` returns 401.

Notes:
- `--no-allow-unauthenticated` keeps it **private**: only Google identities you
  authorize can open it. Grant yourself access:
  ```sh
  gcloud run services add-iam-policy-binding systematlas \
    --region us-central1 \
    --member "user:you@gmail.com" --role roles/run.invoker
  ```
  Then open it through the authenticated proxy:
  ```sh
  gcloud run services proxy systematlas --region us-central1 --port 8080
  # → browse http://localhost:8080
  ```
- For a **link-shareable demo** (e.g. recruiters), replace with
  `--allow-unauthenticated`. ⚠️ Understand what that means: one shared
  workspace for every visitor, no isolation, your Gemini quota exposed.
  Treat the URL as unlisted, set `--max-instances 1..2`, and take it down
  when not needed: `gcloud run services delete systematlas --region us-central1`.
- No `PORT` env var needed — Cloud Run injects it and the server honors it.
- The container serves the built frontend itself, so no separate frontend
  hosting and no CORS config are needed. (`ALLOWED_ORIGINS` only matters if
  you later host the frontend on a different origin.)

## 4. Environment variables

| Variable | Required | Value |
|---|---|---|
| `SYSTEMATLAS_MODE` | yes | `production` (empty per-user workspaces, sign-in required, path-connects disabled) |
| `FIREBASE_PROJECT_ID` | production | GCP/Firebase project id (`systematlas-ai`) |
| `FIREBASE_WEB_API_KEY` | production | Firebase web app apiKey (public value) |
| `SYSTEMATLAS_AUTH` | optional | defaults: `firebase` in production, `none` in demo. `insecure-header` is for local isolation tests ONLY — never deploy with it |
| `GEMINI_API_KEY` | for Ask Atlas chat | via Secret Manager (`--set-secrets`) |
| `ANTHROPIC_API_KEY` | alternative to Gemini | via Secret Manager |
| `GEMINI_MODEL` | optional | `gemini-flash-lite-latest` |
| `ALLOWED_ORIGINS` | optional | only if frontend served from another origin |
| `MAX_ZIP_MB` / `MAX_DB_MB` | optional | ⚠️ Cloud Run caps HTTP/1 request bodies at 32 MiB — larger uploads need the future GCS signed-URL flow |

## 5. Post-deploy smoke test

```sh
URL=$(gcloud run services describe systematlas --region us-central1 --format 'value(status.url)')
curl $URL/health                      # {"ok":true}
curl $URL/api/sources                 # {"mode":"production","sources":[]}
```

Then in the browser: empty workspace with the Connect prompt → upload a small
zip → it appears in sidebar + architecture map → remove it → workspace empty
again → Ask Atlas explains the workspace is empty. Check logs:

```sh
gcloud run services logs read systematlas --region us-central1 --limit 50
```

## 6. Known limits of this demo deployment

- **No persistence:** uploads live on the instance's ephemeral disk; a restart
  or scale-to-zero wipes them. Fine for demos, wrong for real users.
- **Single shared workspace:** no auth, no per-user isolation.
- **32 MiB upload cap** on Cloud Run (HTTP/1) regardless of app limits.
- **LLM spend:** every visitor's Ask Atlas call bills your key. Keep the
  service private or take it down after demos.

Before a public multi-user launch: Firebase Auth, per-user workspaces, GCS
signed-URL uploads, Firestore metadata, per-user LLM quotas — see the
production-readiness plan in the project notes.
