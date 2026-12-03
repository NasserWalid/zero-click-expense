from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import User
from schemas.api_schemas import AnalyticsSummaryResponse
from services.analytics import build_analytics_summary
from services.auth import get_current_user

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.get("/summary", response_model=AnalyticsSummaryResponse)
def get_analytics_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return build_analytics_summary(db, current_user)
