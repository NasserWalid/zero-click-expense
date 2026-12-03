# Zero-Click Expense

![CI](https://github.com/NasserWalid/zero-click-expense/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Click Expense** is an open-source accounting and receipt review platform built with FastAPI, SQLAlchemy 2, SQLite (WAL), Next.js 16, and Docker Compose. It combines persistent receipt storage, a **SYSCOHADA / PCG** imputation engine with custom rules, automatic VAT math verification, multi-provider AI extraction (with explicit demo mode fallback), and a split-screen accounting review workspace.

## System Architecture

```mermaid
flowchart LR
  UI["Next.js 16 SaaS UI\n(/login · /inbox · /expenses · /policies · /rules · /exports · /audit · /integrations)"] -->|"JWT RBAC & Multipart"| API["FastAPI Modular API\n(auth · expenses · policies · rules · exports · audit · ingest)"]
  EXT["Zero-Click Channels\n(n8n · Zapier · Wave/OM SMS)"] -->|"X-API-Key Webhook / Text"| API
  API -->|"Persist & SHA-256"| STORE["ReceiptStorage\n(LocalReceiptStorage / S3-ready)"]
  API -->|"Extract Receipt / Text"| AI["AI & Text Parser\n(Anthropic · OpenAI · Regex · Demo)"]
  API -->|"Impute, Guard & Log"| GOV["Governance & Exports\n(SYSCOHADA/PCG · Anti-Duplicate · AuditLog · Odoo/FEC/XLSX/PDF)"]
  API -->|"SQLAlchemy 2 + Alembic"| DB["SQLite WAL or PostgreSQL 16\n9 Tables"]
```

## Core Capabilities

- **JWT Authentication & Role-Based Access Control (`/login`)**: Salted PBKDF2-SHA256 password hashing + `PyJWT` HS256 tokens across 4 roles (`employee`, `manager`, `accountant`, `admin`). Demo quick-sign-in shortcuts are surfaced automatically in demo mode:
  - `admin@zeroclick.local` / `Admin123!` (`admin`) — full access including API keys and user listing
  - `accountant@zeroclick.local` / `Accountant123!` (`accountant`) — rules, policies, overrides, ERP exports, audit trail
  - `employee@zeroclick.local` / `Employee123!` (`employee`) — own drafts, receipt upload, SMS ingest
- **Immutable Audit Trail (`/audit`)**: Append-only `AuditLog` capturing every expense mutation, policy override, rule/policy update, export generation, and sign-in with structured field-by-field `old → new` diffs (no update or delete endpoints).
- **Accounting & ERP Exports (`/exports`)**:
  - **Odoo Balanced CSV (`odoo_csv`)**: double-entry balanced (`Debit == Credit`) journal import with charge accounts (`6xxxxx`), recoverable VAT (`445200` SYSCOHADA / `445660` PCG), counterparty (`401100` / `521000` / `512000`), and analytic distribution.
  - **FEC Accounting File (`fec`)**: statutory 18-column tab-separated file with balanced `EcritureNum` entries.
  - **Analytical Excel (`.xlsx`)**: 3 styled sheets (`Summary by Category`, `Expense Ledger`, `Flags & Anomalies`).
  - **Consolidated Expense Report (`.pdf`)**: multi-currency HT/VAT/TTC summary, itemized expenses, and sign-off signature block.
- **Split-Screen Review Inbox (`/inbox`)**: Inspect stored receipt images (Zoom +/-, Reset, Rotate, width-fitted at 100%) or PDFs side-by-side (clean PDF preview card on mobile), batch-upload up to 20 receipts at once, resolve **Duplicates & Policy Checks** with inline override reason, verify HT/VAT/TTC math, edit line items, and triage with keyboard shortcuts (`A`, `R`, `J`, `K`).
- **Zero-Click Ingestion Channels (`/integrations`)**: Batch dropzone (`POST /api/v1/expenses/batch-extract`), SMS & Mobile Money parser (`Wave XOF`, `Orange Money XOF`, bank SMS in `EUR`/`USD`/`XOF`), and `X-API-Key`-authenticated webhooks (`POST /api/v1/ingest/webhook`).
- **Anti-Duplicate & Spend Policy Engine (`/policies`)**: Exact SHA-256 (`blocking`) & fuzzy (`warning`) duplicate detection, category caps, mandatory receipt thresholds, weekend alerts, and HTTP `409 Conflict` enforcement until overridden.
- **Alembic & PostgreSQL Production Override**: Zero-friction SQLite WAL out of the box via `docker compose up --build`, or production PostgreSQL 16 + Alembic migrations via `docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build`.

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
| `GET/POST/PATCH/DELETE` | `/api/v1/policies` | Manage spend policies (caps, receipt thresholds, weekend alerts, blocking rules) |
| `POST` | `/api/v1/expenses/batch-extract` | Batch-upload up to 20 receipts with per-file duplicate & policy evaluation |
| `POST` | `/api/v1/ingest/text` | Parse Wave, Orange Money, bank SMS, or email text into a persisted expense |
| `POST` | `/api/v1/ingest/webhook` | `X-API-Key`-authenticated webhook for n8n/Zapier/email forwarders (text or base64 attachment) |
| `GET/POST/DELETE` | `/api/v1/integrations/keys` | Generate (plaintext shown once), list, and revoke webhook `X-API-Key` credentials (`admin`) |
| `POST` | `/api/v1/auth/login` | Exchange email/password for a signed JWT `access_token` |
| `GET` | `/api/v1/auth/me` | Return authenticated user profile and role |
| `GET` | `/api/v1/auth/users` | List workspace users (`admin`) |
| `POST` | `/api/v1/exports/generate` | Download `odoo_csv`, `fec`, `excel`, or `pdf` export (`accountant`/`admin`) |
| `GET` | `/api/v1/exports/history` | List generated export batches (`accountant`/`admin`) |
| `GET` | `/api/v1/audit-logs` | Read-only filterable immutable audit trail (`accountant`/`admin`) |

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
