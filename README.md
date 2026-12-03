# Zero-Click Expense

![CI](https://github.com/NasserWalid/zero-click-expense/actions/workflows/ci.yml/badge.svg)
[![Release: v1.0.0](https://img.shields.io/badge/Release-v1.0.0-0f172a.svg)](https://github.com/NasserWalid/zero-click-expense/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Click Expense** is an open-source, self-hosted accounting review, spend governance, and ERP export platform (`v1.0.0`) built with **FastAPI**, **SQLAlchemy 2 + Alembic**, **SQLite WAL / PostgreSQL 16**, **Next.js 16**, and **Docker Compose**.

It streamlines the full expense lifecycle—from zero-click receipt & Mobile Money SMS ingestion to split-screen accounting verification (**SYSCOHADA** & **PCG**), anti-duplicate and spend policy enforcement, role-based governance with an immutable audit trail, and balanced ERP exports (**Odoo**, **FEC**, **Excel**, **PDF**).

---

## Visual Tour

### Executive Dashboard (`/dashboard`)
Real-time multi-currency KPIs (`XOF`, `EUR`, `USD`), category spend vs. policy caps, monthly spend volume, ingestion channels, AI straight-through rate, and clickable priority anomalies—plus instant **`Ctrl+K`** command palette navigation.

![Executive Dashboard](docs/screenshots/dashboard.png)

### Split-Screen Accounting Review Inbox (`/inbox`)
Side-by-side receipt viewer (zoom, rotate, PDF support) with batch dropzone (up to 20 receipts), automatic HT / VAT / TTC math checks, SYSCOHADA/PCG imputation, inline duplicate & policy override prompts, and keyboard triage (`A`, `R`, `J`, `K`).

![Split-Screen Review Inbox](docs/screenshots/inbox-split-screen.png)

### Accounting Exports & Immutable Audit Trail (`/exports` · `/audit`)
One-click balanced double-entry Odoo CSV, 18-column statutory FEC, 3-sheet analytical Excel, and A4 landscape sign-off PDF exports—every action tracked in an append-only audit log with field-level `old → new` diffs.

![Accounting Exports and Immutable Audit Trail](docs/screenshots/exports-and-audit.png)

---

## System Architecture

```mermaid
flowchart LR
  UI["Next.js 16 SaaS System\n(/dashboard · /inbox · /expenses · /policies · /rules · /exports · /audit · /integrations · Ctrl+K)"] -->|"JWT RBAC & Multipart"| API["FastAPI Modular System\n(auth · analytics · expenses · policies · rules · exports · audit · ingest)"]
  EXT["Zero-Click Intake System\n(n8n · Zapier · Wave/OM SMS · Email Webhooks)"] -->|"X-API-Key Webhook / Text"| API
  API -->|"Persist & SHA-256"| STORE["Receipt Storage System\n(LocalReceiptStorage / S3-ready ABC)"]
  API -->|"Extract Receipt / SMS"| AI["AI & Parsing System\n(Anthropic · OpenAI · Deterministic Regex · Demo)"]
  API -->|"Impute, Guard & Export"| GOV["Accounting & Governance System\n(SYSCOHADA/PCG · Anti-Duplicate · Spend Policies · AuditLog · Odoo/FEC/XLSX/PDF)"]
  API -->|"SQLAlchemy 2 + Alembic"| DB["SQLite WAL or PostgreSQL 16\n9 Relational Tables"]
```

---

## Core Capabilities

- **Executive Dashboard (`/dashboard`) & Command Palette (`Ctrl+K`)**: Multi-currency `approved` / `pending` / `blocked` spend KPIs, AI Straight-Through Processing (STP) rate derived from `audit_logs`, category spend vs. active `SpendPolicy` caps, monthly volume SVG chart, channel breakdown, priority anomaly queue, and global `Ctrl+K` / `Cmd+K` search across pages, recent expenses, and actions.
- **Zero-Click Ingestion (`/integrations` & `/inbox`)**: Single & batch upload (up to 20 JPEG/PNG/WebP/PDF receipts at once), deterministic SMS & Mobile Money parser (**Wave XOF**, **Orange Money XOF**, bank SMS in `EUR`/`USD`/`XOF`), and `X-API-Key`-authenticated webhooks (`POST /api/v1/ingest/webhook`) for n8n, Zapier, or email forwarders.
- **Split-Screen Review Inbox (`/inbox`)**: Persistent receipt storage with SHA-256 checksums, width-fitted zoom/rotate viewer, automatic **SYSCOHADA** and **PCG** chart-of-accounts imputation with custom priority rules (`/rules`), HT/VAT/TTC mismatch detection, editable line items, and keyboard triage (`A`, `R`, `J`, `K`).
- **Anti-Duplicate & Spend Policy Engine (`/policies`)**: Exact SHA-256 (`blocking`) and fuzzy (`warning`) duplicate detection, category caps, mandatory receipt thresholds, weekend alerts, and HTTP `409 Conflict` enforcement until explicitly overridden with a documented reason.
- **JWT Authentication, 4-Role RBAC & Immutable Audit Trail (`/login`, `/audit`)**: PBKDF2-HMAC-SHA256 salted passwords + HS256 JWT across `employee`, `manager`, `accountant`, and `admin` roles, scoped analytics/expenses, and an append-only `AuditLog` with structured field-by-field diffs.
- **Accounting & ERP Exports (`/exports`)**:
  - **Odoo Balanced CSV (`odoo_csv`)**: double-entry balanced (`Debit == Credit`) journal import with charge accounts (`6xxxxx`), recoverable VAT (`445200` SYSCOHADA / `445660` PCG), counterparty (`401100` / `521000` / `512000`), and analytic distribution.
  - **FEC Accounting File (`fec`)**: statutory 18-column tab-separated file with balanced `EcritureNum` entries.
  - **Analytical Excel (`.xlsx`)**: 3 styled sheets (`Summary by Category`, `Expense Ledger`, `Flags & Anomalies`).
  - **Consolidated Expense Report (`.pdf`)**: institutional A4 landscape multi-currency HT/VAT/TTC summary with controller sign-off block.
- **SQLite WAL & PostgreSQL 16 + Alembic**: Runs zero-config on SQLite WAL out of the box, and scales to PostgreSQL 16 via `docker-compose.postgres.yml` and versioned Alembic migrations (`alembic upgrade head`).

---

## Quick Start

### 1. Clone & Configure

```bash
git clone https://github.com/NasserWalid/zero-click-expense.git
cd zero-click-expense
cp .env.example .env
```

### 2. Run with Docker Compose (SQLite WAL — Default)

```bash
docker compose up -d --build
```

- **Web App**: http://localhost:3000 (redirects to `/login` when unauthenticated)
- **Executive Dashboard**: http://localhost:3000/dashboard
- **API & OpenAPI Swagger**: http://localhost:8000/docs
- **Health Check**: http://localhost:8000/health

### 3. Production Deployment with PostgreSQL 16 + Alembic

Set strong credentials (`JWT_SECRET_KEY`, `AUTH_DEMO_SHORTCUTS=false`, `POSTGRES_PASSWORD`, `CORS_ORIGINS`, `NEXT_PUBLIC_API_URL`) in `.env`, then launch the PostgreSQL 16 override:

```bash
docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build
```

The API container automatically runs `alembic upgrade head` against PostgreSQL 16 before starting Uvicorn.

### 4. Seeded Demo Accounts (Demo Mode)

| Role | Email | Password | Permissions |
|------|-------|----------|-------------|
| `admin` | `admin@zeroclick.local` | `Admin123!` | Full access, API keys, user listing, exports, audit, overrides |
| `accountant` | `accountant@zeroclick.local` | `Accountant123!` | Global dashboard, rules, policies, overrides, ERP exports, audit trail |
| `employee` | `employee@zeroclick.local` | `Employee123!` | Personal dashboard/inbox, receipt upload, SMS ingest |

> Disable demo quick-sign-in shortcuts in production by setting `AUTH_DEMO_SHORTCUTS=false` and configuring a live AI provider (`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`).

---

## Project Structure

```text
.
├── alembic/               # Versioned Alembic migrations (SQLite & PostgreSQL 16)
├── core/                  # Database engine (SQLite WAL / PostgreSQL), startup seed
├── docs/screenshots/      # Official v1.0.0 UI screenshots
├── e2e/                   # Official Playwright end-to-end test suite
├── frontend/
│   ├── app/               # Next.js 16 App Router (/login, /dashboard, /inbox, /expenses, /policies, /rules, /exports, /audit, /integrations)
│   ├── components/        # AppShell, CommandPalette (Ctrl+K), ReceiptViewer, ReviewInbox
│   └── lib/               # Typed API client and shared TypeScript interfaces
├── models/                # SQLAlchemy 2 ORM models (9 tables)
├── routers/               # FastAPI routers (auth, analytics, expenses, receipts, rules, policies, ingest, integrations, exports, audit)
├── schemas/               # Pydantic v2 request/response schemas and enums
├── services/              # auth, analytics, accounting (SYSCOHADA/PCG), ai_extractor, policy_engine, ingestion, exports, audit, storage
├── tests/                 # Pytest suites (CRUD, storage/rules, extraction, Sprint 2/3/4)
├── docker-compose.yml     # Full-stack SQLite WAL orchestration
├── docker-compose.postgres.yml # Production PostgreSQL 16 + Alembic override
├── CONTRIBUTING.md        # Contribution & verification guide
└── SECURITY.md            # Security policy & production hardening checklist
```

---

## API Reference

| Method | Path | Role / Auth | Description |
|--------|------|-------------|-------------|
| `GET` | `/health` | Public | API/DB status, active AI mode, default currency/standard, auth flags |
| `POST` | `/api/v1/auth/login` | Public | Authenticate with email/password and receive HS256 JWT |
| `GET` | `/api/v1/auth/me` | Any JWT | Return authenticated user profile and role |
| `GET` | `/api/v1/auth/users` | `admin` | List workspace accounts |
| `GET` | `/api/v1/analytics/summary` | Any JWT | Executive KPIs, STP rate, category vs. policy cap, monthly trend & anomalies (scoped for `employee`) |
| `POST` | `/api/v1/expenses/extract` | Any JWT | Validate (<= 10 MB), persist receipt with SHA-256, and extract invoice & line items |
| `POST` | `/api/v1/expenses/batch-extract` | Any JWT | Batch-upload up to 20 receipts with per-file duplicate & policy checks |
| `GET/POST` | `/api/v1/expenses/` | Any JWT | List (filterable/sortable) and create expenses with auto-imputation & VAT check |
| `GET/PATCH/DELETE` | `/api/v1/expenses/{id}` | Scoped JWT | Retrieve, update, approve/override (HTTP 409 on un-overridden blocks), reject, or delete |
| `GET` | `/api/v1/receipts/{storage_key}` | JWT / `?token=` | Serve stored receipt inline with path traversal guards |
| `GET` | `/api/v1/accounting/standards` | Any JWT | Built-in `SYSCOHADA` and `PCG` charts of accounts |
| `GET/POST/PATCH/DELETE` | `/api/v1/accounting-rules` | `accountant`/`admin` | Priority-ordered custom imputation rules |
| `GET/POST/PATCH/DELETE` | `/api/v1/policies` | `accountant`/`admin` | Spend policies (caps, mandatory receipts, weekend alerts, blocking rules) |
| `POST` | `/api/v1/ingest/text` | Any JWT | Parse Wave, Orange Money, bank SMS, or email text into a persisted expense |
| `POST` | `/api/v1/ingest/webhook` | `X-API-Key` | External webhook intake (text or base64 attachment) for n8n/Zapier |
| `GET/POST/DELETE` | `/api/v1/integrations/keys` | `admin` | Create (plaintext shown once), list, and revoke webhook API keys |
| `POST` | `/api/v1/exports/generate` | `accountant`/`admin` | Download `odoo_csv`, `fec`, `excel`, or `pdf` accounting export |
| `GET` | `/api/v1/exports/history` | `accountant`/`admin` | Audit log of generated export batches |
| `GET` | `/api/v1/audit-logs` | `accountant`/`admin` | Filterable, paginated, read-only immutable audit trail |

---

## Testing & CI

Every pull request runs 4 automated GitHub Actions jobs (`backend`, `frontend`, `docker`, and full-stack Playwright `e2e`):

```bash
# Backend pytest suite
PYTHONPATH=. pytest -v

# Frontend lint, typegen, TypeScript check, and production build
cd frontend && npm run lint && npx next typegen && npx tsc --noEmit && npm run build

# Docker Compose validation (SQLite WAL + PostgreSQL 16)
docker compose config --quiet
docker compose -f docker-compose.yml -f docker-compose.postgres.yml config --quiet

# Full-stack Playwright E2E suite (with Docker Compose running)
cd e2e && npm install && npx playwright test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) for contributor guidelines and production hardening details.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
