# Zero-Click Expense

![CI](https://github.com/NasserWalid/zero-click-expense/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Click Expense** is an open-source accounting and receipt review platform built with FastAPI, SQLAlchemy 2, SQLite (WAL), Next.js 16, and Docker Compose. It combines persistent receipt storage, a **SYSCOHADA / PCG** imputation engine with custom rules, automatic VAT math verification, multi-provider AI extraction (with explicit demo mode fallback), and a split-screen accounting review workspace.

## System Architecture

```mermaid
flowchart LR
  UI["Next.js 16 SaaS UI\n(/inbox · /expenses · /rules)"] -->|"REST JSON & Multipart"| API["FastAPI Modular API\n(routers/expenses · rules · receipts)"]
  API -->|"Persist & SHA-256"| STORE["ReceiptStorage\n(LocalReceiptStorage / S3-ready)"]
  API -->|"Extract Receipt"| AI["Multi-Provider AI Parser\n(Anthropic · OpenAI · Demo Fallback)"]
  API -->|"Impute & Verify VAT"| ACCT["Accounting Engine\n(SYSCOHADA / PCG + Custom Rules)"]
  API -->|"SQLAlchemy 2 ORM"| DB["SQLite (WAL Mode)\nExpense · LineItem · AccountingRule"]
```

## Core Capabilities

- **Split-Screen Review Inbox (`/inbox`)**: Inspect stored receipt images (Zoom +/-, Reset, Rotate) or PDFs side-by-side with an editable accounting form, per-field confidence highlights (`< 80%`), live HT/VAT/TTC balance checks, editable line items, and keyboard triage shortcuts (`A` approve, `R` reject, `J`/`K` next/previous).
- **Persistent Receipt Storage (`services/storage.py`)**: Files uploaded via `/api/v1/expenses/extract` are hashed (SHA-256), stored under sanitized `<uuid>.<ext>` keys inside `STORAGE_DIR`, and served safely via `GET /api/v1/receipts/{storage_key}` with path traversal protection.
- **SYSCOHADA & PCG Accounting Engine (`services/accounting.py`)**: Built-in charts of accounts for `SYSCOHADA` (`605300`, `625100`, `628100`, `604700`, `636000`, `445200`, …) and `PCG` (`606100`, `625100`, `626000`, `606400`, `625600`, `445660`, …), custom priority-ordered merchant rules (`/rules`), and automatic `tax_mismatch_flag` detection (`|HT + VAT - TTC| > 0.02`).
- **Multi-Currency Expense Ledger (`/expenses`)**: Filter by status, category, standard (`SYSCOHADA`/`PCG`), or search query (merchant, invoice number, account code) with dynamic HT, VAT, and TTC totals across `XOF`, `EUR`, and `USD`.
- **Multi-Provider AI Extraction with Explicit Demo Mode**: Uses live vision APIs when `AI_PROVIDER=anthropic` or `openai` is configured with an API key; otherwise transparently runs in realistic `demo` mode with an in-app notice and varied scenarios.

## Tech Stack

| Layer | Technology | Details |
|-------|------------|---------|
| Backend API | FastAPI + Pydantic v2 + Uvicorn | Modular routers (`expenses`, `rules`, `receipts`), env-driven CORS (Python 3.11) |
| Persistence | SQLAlchemy 2 + SQLite (WAL) | `Expense`, `ExpenseLineItem` (cascade), `AccountingRule`, `User`, `Vehicle`, startup seed |
| File Storage | `LocalReceiptStorage` | UUID-named receipt files + SHA-256 checksums + strict traversal guards (S3/MinIO-ready ABC) |
| AI Extraction | `httpx` AsyncClient | Anthropic Messages, OpenAI Chat Completions, and deterministic demo fallback |
| Frontend | Next.js 16 + React 19 + Tailwind CSS 4 | App Router (`/inbox`, `/expenses`, `/rules`), institutional dense layout, `tabular-nums` |
| Containers & CI | Docker Compose + GitHub Actions | Named volume `expense_data:/app/data`, API healthcheck, `pytest`, `eslint`, `tsc`, `next build` |

## Project Structure

```text
.
├── core/                  # Database engine, SQLite WAL pragmas, baseline & demo seed
├── models/                # SQLAlchemy ORM models (Expense, ExpenseLineItem, AccountingRule, User, Vehicle)
├── routers/               # Modular FastAPI routers (expenses.py, rules.py, receipts.py)
├── schemas/               # Pydantic v2 request/response schemas and enums
├── services/              # storage.py, accounting.py (SYSCOHADA/PCG), ai_extractor.py
├── tests/                 # Pytest suites (API CRUD, storage/rules, extraction demo/live)
├── frontend/
│   ├── app/               # Next.js App Router (/inbox, /expenses, /rules)
│   ├── components/        # AppShell, ReceiptViewer, ReviewInbox
│   └── lib/               # Typed API client and shared TypeScript types
├── main.py                # FastAPI entrypoint, CORS, /health, router registration
├── Dockerfile             # Backend container image (python:3.11-slim)
├── docker-compose.yml     # Full-stack orchestration with named volume & healthcheck
├── .env.example           # Environment variables reference
└── requirements.txt       # Pinned Python dependencies
```

## Quick Start

### 1. Clone and configure

```bash
git clone https://github.com/NasserWalid/zero-click-expense.git
cd zero-click-expense
cp .env.example .env
```

### 2. Run with Docker Compose

```bash
docker compose up --build
```

- **Web App (Review Inbox)**: http://localhost:3000/inbox
- **Expense Ledger**: http://localhost:3000/expenses
- **Accounting Rules**: http://localhost:3000/rules
- **API & Swagger Docs**: http://localhost:8000/docs

For self-hosting behind a custom domain or reverse proxy, set `CORS_ORIGINS` and `NEXT_PUBLIC_API_URL` in `.env` before building:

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

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | API status, SQLite check, active AI provider/mode, default currency & accounting standard |
| `POST` | `/api/v1/expenses/extract` | Validate (JPEG/PNG/WebP/PDF, <= 10 MB), persist file with SHA-256, extract structured invoice & line items |
| `GET` | `/api/v1/receipts/{storage_key}` | Serve stored receipt inline with path traversal protection |
| `GET` | `/api/v1/expenses/` | List expenses with `status`, `category`, `accounting_standard`, `search`, and sorting |
| `POST` | `/api/v1/expenses/` | Create expense with `line_items`, auto-imputation, and VAT balance check |
| `GET` | `/api/v1/expenses/{id}` | Retrieve expense with nested `line_items` |
| `PATCH` | `/api/v1/expenses/{id}` | Update fields, line items, status (`approved`/`rejected`), and recompute `tax_mismatch_flag` |
| `DELETE` | `/api/v1/expenses/{id}` | Delete expense (cascades line items) |
| `GET` | `/api/v1/accounting/standards` | Retrieve built-in `SYSCOHADA` and `PCG` charts of accounts |
| `GET/POST/PATCH/DELETE` | `/api/v1/accounting-rules` | Manage custom priority-ordered imputation rules |

## Testing & Verification

```bash
# Backend tests
PYTHONPATH=. pytest -v

# Frontend lint, typegen, type-check, and production build
cd frontend
npm run lint
npx next typegen
npx tsc --noEmit
npm run build

# Docker Compose validation
docker compose config
```

## Roadmap

- S3 / MinIO `ReceiptStorage` adapter and SHA-256 duplicate receipt detection warnings.
- Accounting exports (FEC, SYSCOHADA journal CSV, Sage / Odoo templates).
- Role-based authentication, multi-entity workspaces, and PostgreSQL / Alembic migration path.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
