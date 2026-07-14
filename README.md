# SystemAtlas AI

AI-powered engineering intelligence platform: understand data, codebases, database schemas, and system architecture through a single interface.

> SystemAtlas AI understands repositories, databases, datasets, APIs, and system architecture, allowing users to explore data, understand complex software systems, trace information across layers, and onboard faster through natural-language interaction.

## What's in this MVP

| Section | What it does |
|---|---|
| **Ask Atlas** | Natural-language questions over the whole workspace — answers come with evidence cards, verification labels, diagrams, charts, and suggested follow-ups. Answers can be saved as reports. |
| **Repositories** | Explains repo structure, entry points, tech stack, API routes, DB access code, env vars, and a recommended reading order. |
| **Data Explorer** | Upload a CSV or query the demo database in natural language: stats, trends, anomaly detection, charts, safe read-only SQL. |
| **Schema Explorer** | Tables, columns, keys, relationships, ER diagram, join suggestions, and where each table is used in code. |
| **Architecture Map** | Interactive system diagram: frontend apps, backend services, APIs, database — with data-flow edges derived from static analysis. |
| **Request Flows** | End-to-end request paths (e.g. the payment flow) rendered as step diagrams with code evidence. |
| **Onboarding** | Role/team/task-aware onboarding guide: what to read first, key APIs and tables, glossary, first-week plan. |
| **Reports** | Saved Ask Atlas answers. |

### Cross-layer tracing (the core feature)

SystemAtlas builds a **knowledge graph** from programmatic analysis (never from LLM guesses):

```
Frontend component → API client function → HTTP endpoint → route handler
→ service → repository → SQL statement → database table → column
```

Ask *"Where does the order status displayed on the dashboard come from?"* and you get the full verified path with file/line evidence. When a hop cannot be verified statically, it is labeled as unverified — never invented.

## Architecture

```
SystemAtlas AI/
├── backend/          Express API + analysis engine (Node 22+, no native deps)
│   └── src/
│       ├── indexer/      repo / schema / dataset indexers (static analysis)
│       ├── graph/        knowledge graph + trace path search
│       ├── analysis/     stats, anomaly detection, chart specs, safe SQL
│       ├── ask/          Ask Atlas engine (Anthropic API optional, grounded fallback built in)
│       └── routes/       REST API
├── frontend/         React + Vite developer-tool UI
└── demo/             Complete demo system that gets indexed:
    ├── repos/shopfront/   React storefront (frontend repo)
    ├── repos/shop-api/    Express API (backend repo)
    ├── db/                schema.sql + seed.sql → SQLite (via node:sqlite)
    └── data/              monthly_sales.csv analytics dataset
```

## Running it

```bash
# 1. Backend (port 4000)
cd backend
npm install
npm start

# 2. Frontend (port 5173, proxies /api to the backend)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

**Optional LLM mode:** set `ANTHROPIC_API_KEY` in `backend/.env` to have Claude compose answers over the verified evidence. Without a key, Ask Atlas uses its built-in deterministic answer engine — every demo question still works, fully evidence-backed.

## Demo questions to try

- Explain how the orders page gets its data
- Where is the displayed order status stored?
- Which tables are related to customers?
- Show monthly revenue and detect unusual months
- Explain the payment flow
- Explain the authentication flow
- I joined the payments team — what should I understand first?
- Generate the system architecture
- Trace the order total from the database to the frontend

## Design principles

- **Evidence over eloquence** — every important claim cites a file, line, route, table, column, or query result.
- **Programmatic truth, LLM narration** — parsing, graph building, SQL, and statistics are deterministic; the LLM (when enabled) only explains verified facts.
- **Honest uncertainty** — unverifiable hops are labeled, not fabricated.
- **Safe by construction** — generated SQL is validated read-only (single SELECT, no mutations) before execution.
