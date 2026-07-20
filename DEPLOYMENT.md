# SystemAtlas AI — Private/Demo Deployment on Google Cloud Run

> **Scope: private/demo deployment only.** This app does not yet have
> authentication, per-user workspaces, cloud storage for uploads, or LLM rate
> limiting. Anyone with the URL shares ONE workspace and can see, add, and
> remove its sources — and uploads are lost whenever the instance restarts
> (Cloud Run disks are ephemeral). Do not share the URL publicly.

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
  --set-env-vars SYSTEMATLAS_MODE=production,GEMINI_MODEL=gemini-flash-lite-latest \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest
```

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
| `SYSTEMATLAS_MODE` | yes | `production` (empty workspace, path-connects disabled) |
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
