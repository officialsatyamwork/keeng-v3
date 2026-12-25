"""Save salon brand logos under a local uploads directory."""

from __future__ import annotations

import base64
import re
import uuid
from pathlib import Path

from app.core.config import get_settings
from app.core.errors import AppError

_DATA_URL = re.compile(r"^data:(image/(?:png|jpeg|jpg|webp));base64,(.+)$", re.IGNORECASE | re.DOTALL)
MAX_LOGO_BYTES = 1_500_000  # 1.5 MB
_MAX_BYTES = MAX_LOGO_BYTES


def uploads_root() -> Path:
    """Persistent directory for salon logos. Never falls back to a temp folder."""
    configured = (get_settings().uploads_dir or "").strip()
    root = Path(configured) if configured else Path(__file__).resolve().parents[2] / "uploads"
    root.mkdir(parents=True, exist_ok=True)
    (root / "salons").mkdir(parents=True, exist_ok=True)
    return root


def save_salon_logo_data_url(data_url: str, *, salon_id: uuid.UUID) -> str:
    """Decode a browser data-URL and write it under uploads/salons/. Returns the public URL path."""
    match = _DATA_URL.match((data_url or "").strip())
    if not match:
        raise AppError("Logo must be a PNG, JPG, or WebP image", code="invalid_logo")
    mime = match.group(1).lower()
    raw_b64 = match.group(2)
    try:
        payload = base64.b64decode(raw_b64, validate=True)
    except Exception as exc:
        raise AppError("Logo image is invalid", code="invalid_logo") from exc
    if not payload or len(payload) > _MAX_BYTES:
        raise AppError("Logo must be under 1.5 MB", code="logo_too_large")
    if not _matches_image_bytes(payload, mime):
        raise AppError("Logo must be a PNG, JPG, or WebP image", code="invalid_logo")

    ext = {"image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp"}[mime]
    folder = uploads_root() / "salons"
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{salon_id}.{ext}"
    path = folder / name
    # Drop any previous extension for this salon.
    for old in folder.glob(f"{salon_id}.*"):
        if old != path:
            old.unlink(missing_ok=True)
    path.write_bytes(payload)
    prefix = get_settings().api_prefix.rstrip("/")
    # Same filename is reused on replace, so a version query keeps browsers from showing a cached 404.
    stamp = path.stat().st_mtime_ns
    return f"{prefix}/uploads/salons/{name}?v={stamp}"


def _matches_image_bytes(payload: bytes, mime: str) -> bool:
    if mime == "image/png":
        return payload.startswith(b"\x89PNG\r\n\x1a\n")
    if mime in {"image/jpeg", "image/jpg"}:
        return payload.startswith(b"\xff\xd8")
    if mime == "image/webp":
        return len(payload) >= 12 and payload.startswith(b"RIFF") and payload[8:12] == b"WEBP"
    return False
