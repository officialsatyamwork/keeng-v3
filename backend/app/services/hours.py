"""Salon hours are the source of truth for booking availability."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Salon, Tenant

KOLKATA = ZoneInfo("Asia/Kolkata")
DEFAULT_OPEN = time(10, 0)
DEFAULT_CLOSE = time(19, 0)


def zone_of(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name) if name else KOLKATA
    except ZoneInfoNotFoundError:
        return KOLKATA


async def salon_zone(db: AsyncSession, salon: Salon) -> ZoneInfo:
    tenant = await db.get(Tenant, salon.tenant_id)
    return zone_of(tenant.timezone if tenant is not None else None)


def salon_hours(salon: Salon) -> tuple[time, time]:
    return salon.opens_at or DEFAULT_OPEN, salon.closes_at or DEFAULT_CLOSE


def salon_closed(salon: Salon, day: date) -> bool:
    weekdays = {int(item) for item in (salon.closed_weekdays or [])}
    dates = {str(item) for item in (salon.closed_dates or [])}
    return day.weekday() in weekdays or day.isoformat() in dates


def visit_within_hours(salon: Salon, start: datetime, end: datetime) -> bool:
    """A visit must start and finish inside that day's open window."""
    if salon_closed(salon, start.date()):
        return False
    opens, closes = salon_hours(salon)
    ends_at_midnight = end.time() == time.min and end.date() == start.date() + timedelta(days=1)
    if not ends_at_midnight and end.date() != start.date():
        return False
    if opens < closes:
        return (not ends_at_midnight) and start.time() >= opens and end.time() <= closes
    if ends_at_midnight:
        return start.time() >= opens
    if end.time() <= closes:
        return start.time() < closes
    return start.time() >= opens
