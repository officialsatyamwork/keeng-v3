"""Public salon subdomain, such as kingsman.keeng.app."""

from __future__ import annotations

import re
import unicodedata

from sqlalchemy import func, select

_RESERVED = {
    "www",
    "api",
    "app",
    "login",
    "mail",
    "admin",
    "keeng",
    "localhost",
    "catalogue",
    "dashboard",
    "static",
    "cdn",
    "manage",
}


def slugify_salon(name: str) -> str:
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    text = text[:40].strip("-")
    if not text or text in _RESERVED:
        text = f"{text}-salon" if text else "salon"
        text = text.strip("-")
    return text


def catalogue_place_slug(address: str | None = None, city: str | None = None) -> str:
    """Short location piece for a branch catalogue URL, such as fc-road-pune."""
    return slugify_salon(" ".join(part for part in (address, city) if part)) if (address or city) else ""


def salon_slug_source(name: str, address: str | None = None, city: str | None = None) -> str:
    place = " ".join(part for part in (address, city) if part)
    return f"{name} {place}".strip() if place else name


async def allocate_salon_slug(db, name: str, *, address: str | None = None, city: str | None = None, exclude_id=None) -> str:
    from app.models import Salon

    base = slugify_salon(salon_slug_source(name, address, city))
    candidate = base
    n = 2
    while True:
        stmt = select(Salon.id).where(func.lower(Salon.slug) == candidate)
        if exclude_id is not None:
            stmt = stmt.where(Salon.id != exclude_id)
        taken = await db.scalar(stmt)
        if not taken:
            return candidate
        suffix = f"-{n}"
        candidate = f"{base[: 48 - len(suffix)].strip('-')}{suffix}"
        n += 1


async def assign_salon_slug(db, salon) -> None:
    if getattr(salon, "slug", None):
        return
    salon.slug = await allocate_salon_slug(
        db,
        salon.name,
        address=getattr(salon, "address", None),
        city=getattr(salon, "city", None),
        exclude_id=getattr(salon, "id", None),
    )
