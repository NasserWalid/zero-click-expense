import hashlib
import os
import re
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

MIME_TO_EXTENSION: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}

EXTENSION_TO_MIME: dict[str, str] = {ext: mime for mime, ext in MIME_TO_EXTENSION.items()}

SAFE_STORAGE_KEY_RE = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp|pdf)$")


@dataclass(frozen=True)
class StoredReceipt:
    storage_key: str
    file_sha256: str
    mime_type: str
    file_size_bytes: int
    receipt_url: str


class ReceiptStorage(ABC):
    """Storage abstraction for uploaded receipt files (local disk now, S3/MinIO ready)."""

    @abstractmethod
    def save(self, content: bytes, mime_type: str) -> StoredReceipt:
        """Persist receipt bytes under a safe generated key and return metadata."""

    @abstractmethod
    def resolve(self, storage_key: str) -> tuple[Path, str]:
        """Validate key and return (file_path, mime_type). Raises ValueError or FileNotFoundError."""

    @abstractmethod
    def delete(self, storage_key: str) -> bool:
        """Delete a stored receipt by key if it exists."""


class LocalReceiptStorage(ReceiptStorage):
    """Local filesystem receipt storage with strict path traversal protection."""

    def __init__(self, base_dir: str | Path) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _validate_key(self, storage_key: str) -> str:
        if not storage_key or not SAFE_STORAGE_KEY_RE.fullmatch(storage_key):
            raise ValueError("Invalid receipt storage key")
        return storage_key

    def _safe_path(self, storage_key: str) -> Path:
        clean_key = self._validate_key(storage_key)
        candidate = (self.base_dir / clean_key).resolve()
        if candidate.parent != self.base_dir:
            raise ValueError("Path traversal attempt rejected")
        return candidate

    def save(self, content: bytes, mime_type: str) -> StoredReceipt:
        normalized_mime = mime_type.split(";")[0].strip().lower()
        extension = MIME_TO_EXTENSION.get(normalized_mime)
        if not extension:
            raise ValueError(f"Unsupported MIME type for storage: {normalized_mime}")

        file_sha256 = hashlib.sha256(content).hexdigest()
        storage_key = f"{uuid.uuid4().hex}{extension}"
        target_path = self._safe_path(storage_key)
        target_path.write_bytes(content)

        return StoredReceipt(
            storage_key=storage_key,
            file_sha256=file_sha256,
            mime_type=normalized_mime,
            file_size_bytes=len(content),
            receipt_url=f"/api/v1/receipts/{storage_key}",
        )

    def resolve(self, storage_key: str) -> tuple[Path, str]:
        target_path = self._safe_path(storage_key)
        if not target_path.is_file():
            raise FileNotFoundError(f"Receipt '{storage_key}' not found")
        mime_type = EXTENSION_TO_MIME.get(target_path.suffix.lower(), "application/octet-stream")
        return target_path, mime_type

    def delete(self, storage_key: str) -> bool:
        target_path = self._safe_path(storage_key)
        if target_path.is_file():
            target_path.unlink()
            return True
        return False


def get_storage_dir() -> Path:
    return Path(os.getenv("STORAGE_DIR", "./data/receipts"))


def get_receipt_storage() -> ReceiptStorage:
    return LocalReceiptStorage(get_storage_dir())
