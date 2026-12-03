from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse

from models.domain import User
from services.auth import get_current_user_with_query_token
from services.storage import get_receipt_storage

router = APIRouter(prefix="/api/v1/receipts", tags=["receipts"])


@router.get("/{storage_key:path}")
def get_receipt_file(
    storage_key: str,
    _current_user: User = Depends(get_current_user_with_query_token),
):
    storage = get_receipt_storage()
    try:
        file_path, mime_type = storage.resolve(storage_key)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Receipt file not found.",
        ) from exc

    return FileResponse(
        path=file_path,
        media_type=mime_type,
        headers={
            "Content-Disposition": f'inline; filename="{file_path.name}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
