import hashlib
import hmac
import os
import secrets
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import IngestionApiKey, User
from schemas.api_schemas import IngestionKeyCreate, IngestionKeyCreated, IngestionKeyRead
from services.auth import require_roles

router = APIRouter(prefix="/api/v1/integrations", tags=["integrations"])

KEY_PREFIX = "zce_"


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def require_ingestion_key(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
) -> str:
    """Validate X-API-Key against INGESTION_API_KEY (env) or an active stored key."""
    if not x_api_key or not x_api_key.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-API-Key header.",
            headers={"WWW-Authenticate": "ApiKey"},
        )
    candidate = x_api_key.strip()

    env_key = os.getenv("INGESTION_API_KEY", "").strip()
    if env_key and hmac.compare_digest(candidate, env_key):
        return "env"

    record = (
        db.query(IngestionApiKey)
        .filter(
            IngestionApiKey.key_hash == hash_api_key(candidate),
            IngestionApiKey.is_active.is_(True),
        )
        .first()
    )
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or inactive API key.",
            headers={"WWW-Authenticate": "ApiKey"},
        )
    record.last_used_at = datetime.now(timezone.utc)
    db.commit()
    return record.name


@router.get("/keys", response_model=List[IngestionKeyRead], dependencies=[Depends(require_roles("admin"))])
def list_keys(db: Session = Depends(get_db)):
    return db.query(IngestionApiKey).order_by(IngestionApiKey.id.desc()).all()


@router.post(
    "/keys",
    response_model=IngestionKeyCreated,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles("admin"))],
)
def create_key(payload: IngestionKeyCreate, db: Session = Depends(get_db)):
    raw_key = f"{KEY_PREFIX}{secrets.token_urlsafe(32)}"
    record = IngestionApiKey(
        name=payload.name.strip(),
        key_prefix=raw_key[:12],
        key_hash=hash_api_key(raw_key),
        is_active=True,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return IngestionKeyCreated(
        id=record.id,
        name=record.name,
        key_prefix=record.key_prefix,
        is_active=record.is_active,
        last_used_at=record.last_used_at,
        created_at=record.created_at,
        api_key=raw_key,
    )


@router.delete(
    "/keys/{key_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_roles("admin"))],
)
def delete_key(key_id: int, db: Session = Depends(get_db)):
    record = db.get(IngestionApiKey, key_id)
    if record is None:
        raise HTTPException(status_code=404, detail="API key not found.")
    db.delete(record)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
