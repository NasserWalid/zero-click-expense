from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from services.storage import get_receipt_storage

router = APIRouter(prefix="/api/v1/receipts", tags=["receipts"])


@router.get("/{storage_key:path}")
def get_receipt_file(storage_key: str):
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
