# Zero-Click Expense

![CI](https://github.com/NasserWalid/zero-click-expense/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Click Expense** is a full-stack open-source fleet expense tracking and receipt parsing application built with FastAPI, SQLite (WAL), Next.js 16, and Docker Compose. Upload a receipt (JPEG, PNG, WebP, or PDF), extract structured expense fields via an AI vision provider (or automatic demo mode), persist entries in SQLite, and manage approval workflows (`pending`, `approved`, `rejected`) from the web ledger.

## Tech Stack

| Layer | Technology | Details |
|-------|------------|---------|
| Backend API | FastAPI + Pydantic v2 + Uvicorn | Typed REST endpoints, OpenAPI docs, env-driven CORS (Python 3.11) |
| Persistence | SQLAlchemy 2 + SQLite (WAL) | Transactional storage with `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, and automatic default seeding |
| AI Extraction | Multi-provider (`httpx`) | Supports `anthropic`, `openai`, and explicit `demo` fallback with MIME & 10 MB upload guards |
| Frontend | Next.js 16 + React 19 + Tailwind CSS 4 | TypeScript web UI connected to SQLite CRUD endpoints with live health/demo indicators |
| Containers | Docker + Docker Compose | `api` (`:8000`, with healthcheck) and `frontend` (`:3000`, build-time `NEXT_PUBLIC_API_URL`) |
| Testing & CI | Pytest + HTTPX + GitHub Actions | Backend unit/integration tests, ESLint, Next.js typegen + TypeScript check, production build, Compose validation |

## Project Structure

```text
.
├── core/                  # Database engine, SQLite WAL pragmas, default seed helper
├── models/                # SQLAlchemy ORM models (User, Vehicle, Expense) and PCG account mapping
├── schemas/               # Pydantic v2 request/response schemas and enums
├── services/              # Multi-provider AI receipt extractor (demo, anthropic, openai)
├── tests/                 # Pytest suite (health, CRUD, upload validation, AI demo/live)
├── frontend/              # Next.js 16 / React 19 / Tailwind CSS 4 application
├── main.py                # FastAPI app entrypoint, CORS config, and HTTP routes
├── Dockerfile             # Backend container image (python:3.11-slim)
├── docker-compose.yml     # Full-stack orchestration with API healthcheck
├── .env.example           # Environment variables reference
└── requirements.txt       # Pinned Python dependencies
```

## Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/NasserWalid/zero-click-expense.git
cd zero-click-expense
cp .env.example .env
```

### 2. Run with Docker Compose

```bash
docker compose up --build
```

- **Web UI**: http://localhost:3000
- **API**: http://localhost:8000
- **Interactive API Docs (Swagger)**: http://localhost:8000/docs

For self-hosting behind a custom host or reverse proxy, configure `CORS_ORIGINS` and `NEXT_PUBLIC_API_URL` in `.env` before rebuilding:

```bash
CORS_ORIGINS=https://expenses.example.com
NEXT_PUBLIC_API_URL=https://api.expenses.example.com
docker compose up --build
```

### 3. Local Development (without Docker)

#### Backend (Python 3.11+)

```bash
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

#### Frontend (Node.js 20.9+)

```bash
cd frontend
npm ci
npm run dev
```

By default, the frontend targets `http://localhost:8000` (override with `NEXT_PUBLIC_API_URL`).

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health probe returning API status, SQLite connectivity, active AI provider/mode (`demo` or `live`), and default currency |
| `POST` | `/api/v1/expenses/extract` | Upload a receipt (`receipt` multipart field: JPEG, PNG, WebP, or PDF, max 10 MB) and return typed extraction data with `mode` and optional `notice` |
| `POST` | `/api/v1/expenses/` | Persist a new expense in SQLite (auto-fills default seeded user/vehicle, currency, and accounting code when omitted) |
| `GET` | `/api/v1/expenses/` | List persisted expenses ordered by newest first (`skip`, `limit`, optional `status` filter) |
| `GET` | `/api/v1/expenses/{expense_id}` | Retrieve a single expense by ID |
| `PATCH` | `/api/v1/expenses/{expense_id}` | Update status (`pending`, `approved`, `rejected`) or edit expense fields |
| `DELETE` | `/api/v1/expenses/{expense_id}` | Delete an expense from SQLite (`204 No Content`) |

## Environment Variables

See [`.env.example`](.env.example) for the complete reference:

- `DATABASE_URL` — SQLAlchemy connection string (defaults to `sqlite:///./zero_click_expense.db`; set to `sqlite:////app/data/zero_click_expense.db` in Docker Compose).
- `CORS_ORIGINS` — Comma-separated allowed browser origins (defaults to `http://localhost:3000`).
- `DEFAULT_CURRENCY` — Default 3-letter ISO 4217 currency code shared across backend and frontend (defaults to `EUR`, supports e.g. `XOF`).
- `AI_PROVIDER` — Extraction provider: `demo` (default), `anthropic`, or `openai`. Automatically falls back to `demo` when no matching API key is set.
- `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` — Provider API keys for live vision extraction (optional; leave empty for demo mode).
- `NEXT_PUBLIC_API_URL` — Public backend base URL baked into the Next.js frontend (defaults to `http://localhost:8000`).

## Testing & Verification

### Backend tests

```bash
PYTHONPATH=. pytest -v
```

### Frontend lint, type-check, and build

```bash
cd frontend
npm run lint
npx next typegen
npx tsc --noEmit
npm run build
```

### Docker Compose validation

```bash
docker compose config
```

## Current Status & Roadmap

### Operational Today
- **Full SQLite WAL Persistence & Approval Workflow**: Receipts extracted from the UI are persisted via `/api/v1/expenses/`, survive reloads, and can be approved (`approved`), rejected (`rejected`), filtered, or deleted directly from the web ledger.
- **Multi-Provider AI Receipt Extraction with Explicit Demo Mode**: Configure `AI_PROVIDER=anthropic` or `AI_PROVIDER=openai` with the corresponding API key for live vision extraction (`mode: "live"`). Without an API key (or with `AI_PROVIDER=demo`), the backend safely falls back to deterministic demo extraction (`mode: "demo"`) and the UI displays an explicit demo banner.
- **Configurable Self-Hosting & Hardened CI**: Environment-driven `CORS_ORIGINS`, build-time `NEXT_PUBLIC_API_URL`, Docker API healthcheck, and CI running `pytest`, `eslint`, `next typegen` + `tsc`, `next build`, and `docker compose config`.

### Next Milestones
- Authentication, multi-user roles, and fleet vehicle management endpoints (`/api/v1/users`, `/api/v1/vehicles`).
- Receipt file object storage (local volume / S3-compatible bucket) and side-by-side preview in the review ledger.
- Accounting exports (FEC / CSV) and PostgreSQL migration path via Alembic.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
