# ---- Stage 1: build the frontend
FROM node:24-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: backend + built frontend (single service)
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY backend/package*.json backend/
RUN cd backend && npm ci --omit=dev
COPY backend/ backend/
# Demo sources: only used when SYSTEMATLAS_MODE=demo; harmless otherwise.
COPY demo/ demo/
COPY --from=frontend /app/frontend/dist frontend/dist

# Runtime configuration (no secrets baked in — inject via env / Secret Manager):
#   PORT              — injected by Cloud Run (defaults to 4000 locally)
#   SYSTEMATLAS_MODE  — demo | production (default demo)
#   GEMINI_API_KEY / ANTHROPIC_API_KEY / GEMINI_MODEL
#   ALLOWED_ORIGINS   — comma-separated CORS allowlist (unset = same-origin only use)
#   MAX_ZIP_MB / MAX_DB_MB
EXPOSE 4000
WORKDIR /app/backend
CMD ["node", "src/server.js"]
