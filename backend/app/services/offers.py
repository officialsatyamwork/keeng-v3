"""Catalogue offer eligibility and discount amounts. List prices stay unchanged."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound
from app.models import Offer, OfferService, Service


def _money(value) -> float:
    return round(float(value or 0), 2)


def offer_headline(offer: Offer) -> str:
    if (offer.headline or "").strip():
        return offer.headline.strip()
    value = _money(offer.discount_value)
    if offer.discount_type == "amount":
        return f"Get ₹{value:g} OFF"
    cap = f" up to ₹{_money(offer.max_discount):g}" if offer.max_discount else ""
    return f"Get {value:g}% OFF{cap}"


def offer_is_live(offer: Offer, now: datetime | None = None) -> bool:
    now = now or datetime.now(UTC)
    if not offer.is_active:
        return False
    if offer.starts_at and offer.starts_at > now:
        return False
    if offer.ends_at and offer.ends_at < now:
        return False
    return True


async def offer_service_ids(db: AsyncSession, offer: Offer) -> list[uuid.UUID]:
    return list(await db.scalars(select(OfferService.service_id).where(OfferService.offer_id == offer.id)))


def discount_for_offer(offer: Offer, eligible_total: float) -> float:
    base = _money(eligible_total)
    if base <= 0:
        return 0.0
    if offer.discount_type == "amount":
        return _money(min(_money(offer.discount_value), base))
    raw = _money(base * _money(offer.discount_value) / 100)
    if offer.max_discount is not None:
        raw = min(raw, _money(offer.max_discount))
    return _money(min(raw, base))


async def eligible_total(
    db: AsyncSession,
    offer: Offer,
    lines: list[tuple[uuid.UUID, float]],
) -> float:
    allowed = set(await offer_service_ids(db, offer))
    total = 0.0
    matched = False
    for service_id, amount in lines:
        if allowed and service_id not in allowed:
            continue
        matched = True
        total += _money(amount)
    if offer.kind == "addon" and not matched:
        return 0.0
    if allowed and not matched:
        return 0.0
    return _money(total)


async def assert_offer_for_booking(
    db: AsyncSession,
    salon_id: uuid.UUID,
    offer_id: uuid.UUID | None,
    *,
    kind: str,
    lines: list[tuple[uuid.UUID, float]],
    other_offer_id: uuid.UUID | None = None,
) -> Offer | None:
    if offer_id is None:
        return None
    if other_offer_id and other_offer_id == offer_id:
        raise Conflict("Choose two different offers", code="offer_duplicate")
    offer = await db.get(Offer, offer_id)
    if offer is None or offer.salon_id != salon_id:
        raise NotFound("Offer not found")
    if offer.kind != kind:
        raise Conflict("This offer cannot be used here", code="offer_kind")
    if not offer.show_in_catalogue or not offer_is_live(offer):
        raise Conflict("This offer is not available", code="offer_unavailable")
    base = await eligible_total(db, offer, lines)
    if base <= 0:
        raise Conflict("This offer does not apply to the selected services", code="offer_ineligible")
    if base + 0.001 < _money(offer.min_amount):
        raise Conflict(
            f"This offer needs a bill of at least ₹{_money(offer.min_amount):g}",
            code="offer_min_amount",
        )
    if discount_for_offer(offer, base) <= 0:
        raise Conflict("This offer does not change the amount due", code="offer_zero")
    return offer


async def visit_offer_discount(
    db: AsyncSession,
    salon_id: uuid.UUID,
    offer_id: uuid.UUID | None,
    addon_offer_id: uuid.UUID | None,
    lines: list[tuple[uuid.UUID, float]],
    *,
    booked_at: datetime | None = None,
) -> float:
    """Return the combined offer discount for a booked visit. Missing offers are skipped."""
    if offer_id and addon_offer_id and offer_id == addon_offer_id:
        raise Conflict("Choose two different offers", code="offer_duplicate")
    total = 0.0
    remaining = {service_id: _money(amount) for service_id, amount in lines}
    for current_id, kind in ((offer_id, "special"), (addon_offer_id, "addon")):
        if current_id is None:
            continue
        offer = await db.get(Offer, current_id)
        if offer is None or offer.salon_id != salon_id or offer.kind != kind:
            continue
        if not offer_is_live(offer, booked_at):
            continue
        priced = list(remaining.items())
        base = await eligible_total(db, offer, priced)
        if base <= 0 or base + 0.001 < _money(offer.min_amount):
            continue
        amount = discount_for_offer(offer, base)
        total += amount
        if amount > 0 and base > 0:
            share = amount / base
            allowed = set(await offer_service_ids(db, offer))
            for service_id, value in list(remaining.items()):
                if allowed and service_id not in allowed:
                    continue
                remaining[service_id] = _money(max(0, value * (1 - share)))
    bill = _money(sum(amount for _sid, amount in lines))
    return _money(min(total, bill))


async def service_lines_for_ids(db: AsyncSession, salon_id: uuid.UUID, service_ids: list[uuid.UUID]) -> list[tuple[uuid.UUID, float]]:
    if not service_ids:
        return []
    rows = list(
        await db.scalars(select(Service).where(Service.salon_id == salon_id, Service.id.in_(service_ids)))
    )
    by_id = {row.id: row for row in rows}
    lines = []
    for service_id in service_ids:
        service = by_id.get(service_id)
        if service is None:
            raise NotFound("Service not found")
        from app.services.gst import payable as gst_payable

        lines.append((service.id, gst_payable(service.price, service.gst_rate, bool(service.gst_included))))
    return lines
