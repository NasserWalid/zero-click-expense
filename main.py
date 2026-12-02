import os
from contextlib import asynccontextmanager
from typing import List, Optional

import httpx
from fastapi import Depends, FastAPI, File, HTTPException, Query, Response, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from core.database import Base, SessionLocal, engine, get_db, seed_default_records
from models.domain import Expense, User, Vehicle, resolve_account_code
from schemas.api_schemas import (
    ExpenseCreate,
    ExpenseRead,
    ExpenseStatus,
    ExpenseUpdate,
    ExtractionResponse,
    HealthResponse,
    get_default_currency,
)
from services.ai_extractor import (
    ALLOWED_MIME_TYPES,
    MAX_UPLOAD_SIZE_BYTES,
    ReceiptAIParser,
    resolve_ai_runtime,
)


def parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:3000")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:3000"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_default_records(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="Zero-Click Expense & Fleet Management API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
    )


@app.post("/api/v1/expenses/extract", response_model=ExtractionResponse)
async def extract_expense(receipt: UploadFile = File(...)):
    content_type = (receipt.content_type or "").split(";")[0].strip().lower()
    if content_type not in ALLOWED_MIME_TYPES:
        allowed_list = ", ".join(sorted(ALLOWED_MIME_TYPES))
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported file type '{content_type or 'unknown'}'. Allowed: {allowed_list}.",
        )

    file_bytes = await receipt.read(MAX_UPLOAD_SIZE_BYTES + 1)
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(file_bytes) > MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="File too large. Maximum allowed size is 10 MB.",
        )

    parser = ReceiptAIParser()
    try:
        return await parser.extract_data_from_image(
            file_bytes,
            content_type=content_type,
            filename=receipt.filename or "receipt",
        )
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI extraction provider error: {exc}",
        ) from exc


@app.post(
    "/api/v1/expenses/",
    response_model=ExpenseRead,
    status_code=status.HTTP_201_CREATED,
)
def create_expense(payload: ExpenseCreate, db: Session = Depends(get_db)):
    user_id = payload.user_id
    if user_id is not None:
        if db.get(User, user_id) is None:
            raise HTTPException(status_code=404, detail="User not found")
    else:
        default_user = db.query(User).order_by(User.id).first()
        user_id = default_user.id if default_user is not None else None

    vehicle_id = payload.vehicle_id
    if vehicle_id is not None:
        if db.get(Vehicle, vehicle_id) is None:
            raise HTTPException(status_code=404, detail="Vehicle not found")
    else:
        default_vehicle = db.query(Vehicle).order_by(Vehicle.id).first()
        vehicle_id = default_vehicle.id if default_vehicle is not None else None

    currency = (payload.currency or get_default_currency()).strip().upper()
    account_code = (
        payload.account_code.strip()
        if payload.account_code and payload.account_code.strip()
        else resolve_account_code(payload.category)
    )

    expense = Expense(
        user_id=user_id,
        vehicle_id=vehicle_id,
        merchant=payload.merchant.strip(),
        amount=round(payload.amount, 2),
        currency=currency,
        category=payload.category.strip().lower(),
        account_code=account_code,
        confidence_score=payload.confidence_score,
        receipt_url=payload.receipt_url,
        file_name=payload.file_name,
        status=payload.status.value,
        extraction_mode=payload.extraction_mode.value,
    )
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return expense


@app.get("/api/v1/expenses/", response_model=List[ExpenseRead])
def list_expenses(
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=1000),
    status_filter: Optional[ExpenseStatus] = Query(None, alias="status"),
    db: Session = Depends(get_db),
):
    query = db.query(Expense)
    if status_filter is not None:
        query = query.filter(Expense.status == status_filter.value)
    return (
        query.order_by(Expense.created_at.desc(), Expense.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )


@app.get("/api/v1/expenses/{expense_id}", response_model=ExpenseRead)
def get_expense(expense_id: int, db: Session = Depends(get_db)):
    expense = db.get(Expense, expense_id)
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found")
    return expense


@app.patch("/api/v1/expenses/{expense_id}", response_model=ExpenseRead)
def update_expense(
    expense_id: int,
    payload: ExpenseUpdate,
    db: Session = Depends(get_db),
):
    expense = db.get(Expense, expense_id)
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found")

    updates = payload.model_dump(exclude_unset=True)
    if "merchant" in updates and updates["merchant"] is not None:
        expense.merchant = updates["merchant"].strip()
    if "amount" in updates and updates["amount"] is not None:
        expense.amount = round(updates["amount"], 2)
    if "currency" in updates and updates["currency"] is not None:
        expense.currency = updates["currency"].strip().upper()
    if "category" in updates and updates["category"] is not None:
        expense.category = updates["category"].strip().lower()
        if "account_code" not in updates:
            expense.account_code = resolve_account_code(expense.category)
    if "account_code" in updates and updates["account_code"] is not None:
        expense.account_code = updates["account_code"].strip()
    if "confidence_score" in updates:
        expense.confidence_score = updates["confidence_score"]
    if "receipt_url" in updates:
        expense.receipt_url = updates["receipt_url"]
    if "file_name" in updates:
        expense.file_name = updates["file_name"]
    if "status" in updates and updates["status"] is not None:
        expense.status = updates["status"].value
    if "extraction_mode" in updates and updates["extraction_mode"] is not None:
        expense.extraction_mode = updates["extraction_mode"].value

    db.commit()
    db.refresh(expense)
    return expense


@app.delete("/api/v1/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(expense_id: int, db: Session = Depends(get_db)):
    expense = db.get(Expense, expense_id)
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found")
    db.delete(expense)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
