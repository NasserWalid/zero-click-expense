# Zero-Click Expense

![CI](https://github.com/NasserWalid/zero-click-expense/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Click Expense** is a fleet expense management prototype combining a FastAPI backend and a Next.js web interface. It provides REST endpoints for tracking fleet expenses (`User`, `Vehicle`, `Expense`) backed by SQLite in WAL mode, alongside a receipt upload workflow that extracts structured expense fields and presents them in an accounting review ledger.

## Tech Stack

| Layer | Technology | Details |
|-------|------------|---------|
| Backend API | FastAPI + Pydantic v2 + Uvicorn | Typed REST endpoints and OpenAPI docs (Python 3.11) |
| Persistence | SQLAlchemy 2 + SQLite (WAL) | Transactional storage with `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON` |
| Frontend | Next.js 16 + React 19 + Tailwind CSS 4 | TypeScript web UI for receipt upload, KPI tracking, and review ledger |
| Containers | Docker + Docker Compose | Separate `api` (`:8000`) and `frontend` (`:3000`) services |
| Testing & CI | Pytest + HTTPX + GitHub Actions | Backend integration tests and frontend production build checks |

## Project Structure

```text
.
├── core/                  # Database engine, SQLite WAL configuration, session helper
├── models/                # SQLAlchemy ORM models (User, Vehicle, Expense)
├── schemas/               # Pydantic v2 schemas and ExpenseStatus enum
├── services/              # AI receipt parser service (structured demo mode)
├── tests/                 # Pytest suite (API CRUD + receipt extraction)
├── frontend/              # Next.js 16 / React 19 / Tailwind CSS 4 application
├── main.py                # FastAPI app entrypoint and HTTP routes
├── Dockerfile             # Backend container image (python:3.11-slim)
├── docker-compose.yml     # Full-stack local orchestration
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
npm install
npm run dev
```

By default, the frontend targets `http://localhost:8000` (override with `NEXT_PUBLIC_API_URL`).

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check (`{"status": "ok"}`) |
| `POST` | `/api/v1/expenses/extract` | Upload a receipt image (`receipt` multipart field) and return extracted expense fields |
| `POST` | `/api/v1/expenses/` | Create an expense linked to an existing `user_id` and `vehicle_id` |
| `GET` | `/api/v1/expenses/` | List expenses with pagination (`skip`, `limit`) and optional `status` filter (`pending`, `approved`, `rejected`) |
| `GET` | `/api/v1/expenses/{expense_id}` | Retrieve a single expense by ID |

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

## Environment Variables

See [`.env.example`](.env.example) for the full list of variables:

- `DATABASE_URL` — SQLAlchemy database URL (defaults to `sqlite:///./zero_click_expense.db`; set to `sqlite:////app/data/zero_click_expense.db` in Docker Compose).
- `NEXT_PUBLIC_API_URL` — Base URL used by the frontend to reach the FastAPI backend (defaults to `http://localhost:8000`).
- `CORS_ORIGINS`, `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` — Documented in `.env.example` for upcoming environment-driven CORS and multi-provider VLM/OCR integration.

## Current Status & Roadmap

This repository is an active prototype under preparation for production hardening:

- **AI Receipt Extraction (Demo Mode)**: `services/ai_extractor.py` currently operates in **structured demo mode** — it simulates vision model latency and returns a deterministic JSON payload (`amount`, `category`, `merchant`, `confidence_score`) rather than calling an external OCR or VLM API.
- **In-Progress Milestones**:
  - **Multi-provider VLM/OCR extraction**: Wire `AI_PROVIDER`, `ANTHROPIC_API_KEY`, and `OPENAI_API_KEY` to real vision/OCR adapters with structured output validation and fallback handling.
  - **Full frontend persistence**: Connect the frontend review ledger and validation workflow directly to the `/api/v1/expenses/` CRUD endpoints (currently, extracted entries and validation states live in client-side session state).
  - **Expanded CI pipeline**: Add frontend linting (`npm run lint`), TypeScript checks (`npx tsc --noEmit`), and security/dependency checks alongside the existing backend `pytest` and frontend `npm run build` jobs.
  - **Environment-driven configuration & production readiness**: Externalize `CORS_ORIGINS`, add user/vehicle management endpoints, approval workflows, and a migration path to PostgreSQL.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
