import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from core.database import (
    Base,
    SessionLocal,
    engine,
    ensure_schema_columns,
    get_db,
    seed_default_records,
)
from routers.analytics import router as analytics_router
from routers.audit import router as audit_router
from routers.auth import router as auth_router
from routers.expenses import router as expenses_router
from routers.exports import router as exports_router
from routers.ingest import router as ingest_router
from routers.integrations import router as integrations_router
from routers.policies import router as policies_router
from routers.receipts import router as receipts_router
from routers.rules import router as rules_router
from schemas.api_schemas import AccountingStandard, HealthResponse, get_default_currency
from services.accounting import get_default_accounting_standard
from services.ai_extractor import resolve_ai_runtime
from services.auth import is_auth_enabled, is_demo_shortcuts_enabled


def parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:3000")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:3000"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns(engine)
    db = SessionLocal()
    try:
        seed_default_records(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="Zero-Click Expense — Accounting & Receipt Review API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(expenses_router)
app.include_router(receipts_router)
app.include_router(rules_router)
app.include_router(policies_router)
app.include_router(integrations_router)
app.include_router(ingest_router)
app.include_router(exports_router)
app.include_router(audit_router)
app.include_router(analytics_router)


@app.get("/health", response_model=HealthResponse)
def health(response: Response, db: Session = Depends(get_db)):
    provider, mode = resolve_ai_runtime()
    try:
        db.execute(text("SELECT 1"))
        db_status = "ok"
        api_status = "ok"
    except Exception:
        db_status = "error"
        api_status = "degraded"
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return HealthResponse(
        status=api_status,
        database=db_status,
        ai_provider=provider,
        ai_mode=mode,
        default_currency=get_default_currency(),
        default_accounting_standard=AccountingStandard(get_default_accounting_standard()),
        auth_enabled=is_auth_enabled(),
        auth_demo_shortcuts=is_demo_shortcuts_enabled(),
    )
