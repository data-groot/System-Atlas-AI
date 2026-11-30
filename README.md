# SystemAtlas AI

AI-powered engineering intelligence platform: index repositories, databases, and datasets into a single evidence-backed knowledge graph, then explore architecture, trace data across layers, and ask grounded questions in natural language.

**Live app:** https://systematlas-300725924484.us-central1.run.app (sign in with Google — each user gets a private workspace)

> SystemAtlas AI understands repositories, databases, datasets, APIs, and system architecture — letting you explore how a system fits together, trace information from a UI element down to the database column that produces it, and get answers backed by real file-and-line evidence rather than LLM guesses.

## What it does

| Section | What it does |
|---|---|
| **Ask Atlas** | Natural-language questions over the whole workspace, answered by a multi-agent pipeline (see below). Answers come with evidence cards, verification labels, diagrams, charts, and follow-ups, and can be saved as reports. |
| **Architecture Map** | Interactive, pannable/zoomable system diagram — components, API functions, endpoints, tools, repository functions, and tables — with animated, directional data-flow edges derived from static analysis. Overview / Detailed / Trace modes, per-source grouping, and a minimap. |
| **End-to-End Flows** | Full request paths (UI → API → tool → repository → table) rendered as step diagrams with code evidence, grouped by source. |
| **Repositories** | Repo structure, entry points, tech stack, API routes, DB-access code, environment variables, and a recommended reading order. |
| **Databases** | Upload a SQLite file (opened read-only) or paste schema DDL. Tables, columns, keys, relationships, an animated ER diagram, join suggestions, and a read-only SQL workbench. |
| **Datasets** | Upload a CSV for automatic typing and profiling, stats, trend and anomaly detection, charts, and natural-language analysis. |
| **Reports** | Saved Ask Atlas answers. |

### Cross-layer tracing (the core idea)

SystemAtlas builds a **knowledge graph** from programmatic static analysis — never from LLM output:

```
Frontend component → API client function → HTTP endpoint → route handler
→ tool → repository function → SQL statement → database table → column
```

Every edge carries evidence (`file`, `line`, `snippet`) and a `verified` flag. Ask *"Where does the order status shown on the dashboard come from?"* and you get the full verified path. When a hop cannot be confirmed statically, it is labeled unverified — never invented.

## Multi-agent orchestration (Ask Atlas)

Ask Atlas is powered by a **LangGraph / LangChain multi-agent pipeline**. Rather than sending one prompt to one model, a question flows through specialized agents that each own a slice of the workspace, and a separate verification step checks their claims against the index before anything reaches the user.

```
question
   │
   ▼
Supervisor ──── routes intent to the relevant specialists
   │            (deterministic intent → agent plans; LLM only for ambiguous cases)
   ▼
Specialists (run in parallel)
   ├── Repository Agent    — code structure, endpoints, call chains
   ├── Architecture Agent  — cross-system connections, data flows
   └── Dataset Agent       — CSV stats, trends, anomalies
   │
   ▼
Verification Agent ──── deliberately NON-LLM; mechanically re-checks each claim
   │                    (file / line / symbol / table exists in the index?)
   ▼
Response Composer ──── assembles one grounded answer + evidence
```

**How it's built**
- **`@langchain/langgraph`** `createReactAgent` for the specialist agents, with **`@langchain/core`** `tool()` definitions validated by **`zod`** schemas.
- The **supervisor** uses deterministic intent → plan routing first (e.g. an architecture question fans out to the Repository + Architecture agents), falling back to the LLM only for genuinely ambiguous questions.
- The **verification agent is intentionally not an LLM** — it re-derives each claimed fact against the static index, so the pipeline can label claims as verified/unverified mechanically instead of trusting the model.
- Specialists run **in parallel** and record every tool call into a shared orchestration state, which is returned to the UI (`composedBy`, `orchestration`, `verification`) for transparency.
- Behind a `MULTI_AGENT` flag (on by default). A robust **fallback chain** keeps Ask Atlas working in every configuration: multi-agent → single ReAct agent → single grounded completion → deterministic template. With no LLM key at all, the deterministic engine still answers every question, fully evidence-backed.

**LLM providers:** the pipeline is model-agnostic and fails over across configured providers — Anthropic (Claude) and Google (Gemini). The public deployment runs on Gemini.

## Tech stack

- **Backend:** Node.js (ESM), Express, `node:sqlite` (read-only for user databases; in-memory for the demo), hand-rolled static analysis for JS/TS and Python (imports/exports, Express/FastAPI/Flask routes, HTTP client calls, SQL/table resolution).
- **AI:** `@langchain/langgraph`, `@langchain/core`, `@langchain/anthropic`, `@langchain/google-genai`, `zod`.
- **Frontend:** React + Vite, React Router, Recharts, a custom dark design system, hand-built SVG architecture/flow canvas (pan/zoom/trace) and ER diagram.
- **Auth & hosting (production):** Firebase Authentication (Google sign-in), Google Cloud Run, Artifact Registry, and Secret Manager. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Modes

SystemAtlas runs in two modes via `SYSTEMATLAS_MODE`:

- **`demo`** (default, local dev) — preloads a sample system (a React storefront, an Express API, a SQLite shop database, and a sales dataset) so every feature is explorable immediately. No sign-in.
- **`production`** — starts with a completely empty workspace, requires sign-in, and gives **each user their own private, isolated workspace**. One user never sees, queries, or can delete another user's sources, files, graph, or reports. Server-local filesystem paths are disabled; sources are connected only via browser-safe uploads (ZIP, SQLite file, DDL paste, CSV).

## Running it locally

```bash
# Backend (port 4000)
cd backend
npm install
npm start

# Frontend (port 5173, proxies /api to the backend)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. This runs in demo mode with the sample system preloaded.

**Enable LLM answers (optional):** set `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`) in `backend/.env`. Without a key, Ask Atlas uses its deterministic, evidence-backed engine — every demo question still works. Secrets live only in `.env` (gitignored) or, in production, in Secret Manager — never in the repo or the container image.

## Demo questions to try

- Explain how the orders page gets its data
- Where is the displayed order status stored?
- Which tables are related to customers?
- Show monthly revenue and detect unusual months
- Explain the payment flow
- Generate the system architecture
- Trace the order total from the database to the frontend

## Design principles

- **Evidence over eloquence** — every important claim cites a file, line, route, table, column, or query result.
- **Programmatic truth, LLM narration** — parsing, graph building, SQL, and statistics are deterministic; agents only explain verified facts, and a non-LLM verifier checks them.
- **Honest uncertainty** — unverifiable hops are labeled, not fabricated.
- **Safe by construction** — generated SQL is validated read-only (single SELECT, no mutations); user databases are opened read-only; uploads are sandboxed and per-user isolated.
