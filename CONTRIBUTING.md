# Contributing to Zero-Click Expense

Thank you for your interest in contributing to **Zero-Click Expense**. All code, commit messages, API payloads, UI copy, and documentation in this repository are maintained in **English**.

## Development Setup

### Option 1 — Docker Compose (Recommended)

Docker Compose starts the FastAPI backend (`:8000`) and Next.js 16 frontend (`:3000`) with zero host-level Python or Node.js installation required:

```bash
cp .env.example .env
docker compose up --build
```

To test against **PostgreSQL 16** with Alembic migrations:

```bash
docker compose -f docker-compose.yml -f docker-compose.postgres.yml up --build
```

### Option 2 — Local Toolchains

- **Backend**: Python 3.11+
  ```bash
  python -m venv .venv
  source .venv/bin/activate   # Windows PowerShell: .venv\Scripts\Activate.ps1
  pip install -r requirements.txt
  uvicorn main:app --reload --port 8000
  ```
- **Frontend**: Node.js 20.9+
  ```bash
  cd frontend
  npm ci
  npm run dev
  ```

## Verification Checklist

Before opening a Pull Request, run the full verification suite:

### 1. Backend Tests & Migrations

```bash
PYTHONPATH=. pytest -v
DATABASE_URL=sqlite:///./tmp_check.db alembic upgrade head
rm -f tmp_check.db*
```

### 2. Frontend Lint, Type-Check & Build

```bash
cd frontend
npm run lint
npx next typegen
npx tsc --noEmit
npm run build
```

### 3. Docker Compose Configuration

```bash
docker compose config --quiet
docker compose -f docker-compose.yml -f docker-compose.postgres.yml config --quiet
```

### 4. End-to-End Playwright Suite

Start the stack (`docker compose up -d --build`) and run:

```bash
cd e2e
npm install
npx playwright install chromium
npx playwright test
```

## Pull Request Guidelines

1. Branch from `main` using a descriptive branch name (`feat/...`, `fix/...`, `docs/...`).
2. Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
3. Keep PRs focused, include unit/integration tests for backend logic, and update `README.md` or `.env.example` when introducing new endpoints or environment variables.
4. Never commit `.env`, `*.db*`, `data/`, or local audit artifacts.
5. Ensure all GitHub Actions checks (`backend`, `frontend`, `docker`, and `e2e`) pass before requesting review.
