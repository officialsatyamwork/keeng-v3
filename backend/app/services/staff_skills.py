"""Staff service skills. First-time setup can skip expertise and still book."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Membership, Role, Salon, Service, StaffProfile, StaffService, Tenant, User
from app.services.entitlements import ensure_subscription


async def salon_setup_open(db: AsyncSession, salon: Salon) -> bool:
    """True while this salon is still in first-time Super Admin onboarding."""
    tenant = await db.get(Tenant, salon.tenant_id)
    if tenant is None:
        return False
    sub = await ensure_subscription(db, tenant)
    if not bool(sub.trial_activated):
        return True
    owner = await db.scalar(
        select(User)
        .join(Membership, Membership.user_id == User.id)
        .where(
            Membership.salon_id == salon.id,
            User.is_active.is_(True),
            User.role == Role.super_admin,
        )
        .limit(1)
    )
    return bool(owner is not None and owner.terms_accepted_at is None)


async def grant_setup_skills(db: AsyncSession, salon: Salon) -> None:
    """Give onboarding staff every current service so demo booking can assign them."""
    if not await salon_setup_open(db, salon):
        return
    service_ids = list(
        await db.scalars(select(Service.id).where(Service.salon_id == salon.id, Service.is_active.is_(True)))
    )
    if not service_ids:
        return
    people = list(
        await db.scalars(
            select(User.id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.salon_id == salon.id,
                User.is_active.is_(True),
                User.role.in_([Role.staff, Role.employee]),
            )
        )
    )
    if not people:
        return
    existing_rows = (
        await db.execute(
            select(StaffService.user_id, StaffService.service_id).where(
                StaffService.user_id.in_(people),
                StaffService.service_id.in_(service_ids),
            )
        )
    ).all()
    owned: dict[uuid.UUID, set[uuid.UUID]] = {user_id: set() for user_id in people}
    for user_id, service_id in existing_rows:
        owned[user_id].add(service_id)
    # Empty expertise still means they can do every current service. A chosen subset stays as picked.
    for user_id, skills in owned.items():
        if skills:
            continue
        for service_id in service_ids:
            db.add(StaffService(user_id=user_id, service_id=service_id))
    await db.flush()


def _category_key(service: Service) -> str:
    if service.category_id:
        return str(service.category_id)
    return (service.category or "other").strip().lower()


def audience_allows_service(audience: str | None, for_whom: str | None) -> bool:
    """Men-only staff skip women services. Women-only staff skip men services."""
    side = audience or "all"
    who = for_whom or "all"
    if side == "women" and who == "men":
        return False
    if side == "men" and who == "women":
        return False
    return True


async def grant_new_service_to_all_rounders(db: AsyncSession, salon: Salon, service_id: uuid.UUID) -> None:
    """Give a new service to staff who already cover that category or every other service."""
    service = await db.get(Service, service_id)
    if service is None or service.salon_id != salon.id or not service.is_active:
        return
    setup_open = await salon_setup_open(db, salon)
    salon_services = list(
        await db.scalars(select(Service).where(Service.salon_id == salon.id, Service.is_active.is_(True)))
    )
    other_ids = {row.id for row in salon_services if row.id != service_id}
    category_others = {
        row.id
        for row in salon_services
        if row.id != service_id and _category_key(row) == _category_key(service)
    }
    people = list(
        await db.scalars(
            select(User.id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.salon_id == salon.id,
                User.is_active.is_(True),
                User.role.in_([Role.staff, Role.employee]),
            )
        )
    )
    if not people:
        return
    existing_rows = (
        await db.execute(
            select(StaffService.user_id, StaffService.service_id).where(StaffService.user_id.in_(people))
        )
    ).all()
    owned: dict[uuid.UUID, set[uuid.UUID]] = {user_id: set() for user_id in people}
    for user_id, owned_id in existing_rows:
        owned[user_id].add(owned_id)
    profiles = {
        row.user_id: row
        for row in (await db.scalars(select(StaffProfile).where(StaffProfile.user_id.in_(people)))).all()
    }
    for user_id, skills in owned.items():
        if service_id in skills:
            continue
        profile = profiles.get(user_id)
        audience = (profile.client_audience if profile else None) or infer_client_audience(skills, salon_services)
        if not audience_allows_service(audience, service.for_whom):
            continue
        covers_category = bool(category_others) and category_others <= skills
        all_rounder = bool(other_ids) and other_ids <= skills
        setup_blank = setup_open and not skills
        if covers_category or all_rounder or setup_blank:
            db.add(StaffService(user_id=user_id, service_id=service_id))
    await db.flush()


async def grant_setup_skills_for_salon_id(db: AsyncSession, salon_id: uuid.UUID) -> None:
    salon = await db.get(Salon, salon_id)
    if salon is not None:
        await grant_setup_skills(db, salon)


async def _salon_staff_ids(db: AsyncSession, salon_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        await db.scalars(
            select(User.id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.salon_id == salon_id,
                User.is_active.is_(True),
                User.role.in_([Role.staff, Role.employee]),
            )
        )
    )


async def service_assignee_ids(db: AsyncSession, salon_id: uuid.UUID, service_id: uuid.UUID) -> list[uuid.UUID]:
    people = await _salon_staff_ids(db, salon_id)
    if not people:
        return []
    return list(
        await db.scalars(
            select(StaffService.user_id).where(
                StaffService.service_id == service_id,
                StaffService.user_id.in_(people),
            )
        )
    )


async def ensure_service_has_staff(db: AsyncSession, salon: Salon, service_id: uuid.UUID) -> None:
    """Every active service needs at least one staff member who can take that client."""
    service = await db.get(Service, service_id)
    if service is None or service.salon_id != salon.id or not service.is_active:
        return
    if await service_assignee_ids(db, salon.id, service_id):
        return
    people = await _salon_staff_ids(db, salon.id)
    if not people:
        return
    users = {
        row.id: row
        for row in (await db.scalars(select(User).where(User.id.in_(people)))).all()
    }
    profiles = {
        row.user_id: row
        for row in (await db.scalars(select(StaffProfile).where(StaffProfile.user_id.in_(people)))).all()
    }
    salon_services = list(
        await db.scalars(select(Service).where(Service.salon_id == salon.id, Service.is_active.is_(True)))
    )
    existing_rows = (
        await db.execute(
            select(StaffService.user_id, StaffService.service_id).where(StaffService.user_id.in_(people))
        )
    ).all()
    owned: dict[uuid.UUID, set[uuid.UUID]] = {user_id: set() for user_id in people}
    for user_id, owned_id in existing_rows:
        owned[user_id].add(owned_id)
    ranked: list[tuple[int, str, uuid.UUID]] = []
    for user_id in people:
        profile = profiles.get(user_id)
        audience = (profile.client_audience if profile else None) or infer_client_audience(owned[user_id], salon_services)
        can_serve = audience_allows_service(audience, service.for_whom) and (
            (service.for_whom or "all") not in {"women", "men"}
            or serves_client(audience, service.for_whom)
        )
        same_category = any(
            row.id in owned[user_id] and row.id != service_id and _category_key(row) == _category_key(service)
            for row in salon_services
        )
        rank = 0 if can_serve and same_category else 1 if can_serve else 2
        ranked.append((rank, (users[user_id].full_name or "").lower(), user_id))
    ranked.sort()
    db.add(StaffService(user_id=ranked[0][2], service_id=service_id))
    await db.flush()


async def ensure_salon_services_have_staff(db: AsyncSession, salon: Salon) -> None:
    service_ids = list(
        await db.scalars(select(Service.id).where(Service.salon_id == salon.id, Service.is_active.is_(True)))
    )
    for service_id in service_ids:
        await ensure_service_has_staff(db, salon, service_id)


async def assert_skills_keep_coverage(
    db: AsyncSession,
    salon: Salon,
    user_id: uuid.UUID,
    chosen_ids: list[uuid.UUID],
) -> None:
    """Block removing the last staff member from an active service."""
    from app.core.errors import Conflict

    current = set(
        await db.scalars(
            select(StaffService.service_id)
            .join(Service, Service.id == StaffService.service_id)
            .where(
                StaffService.user_id == user_id,
                Service.salon_id == salon.id,
                Service.is_active.is_(True),
            )
        )
    )
    dropped = current - set(chosen_ids)
    if not dropped:
        return
    services = {
        row.id: row
        for row in (await db.scalars(select(Service).where(Service.id.in_(dropped)))).all()
    }
    for service_id in dropped:
        others = [staff_id for staff_id in await service_assignee_ids(db, salon.id, service_id) if staff_id != user_id]
        if others:
            continue
        name = services[service_id].name if service_id in services else "This service"
        raise Conflict(f"Assign {name} to another staff member first", code="service_needs_staff")


def infer_client_audience(skill_ids: set[uuid.UUID] | list[uuid.UUID], services: list[Service]) -> str:
    """Guess all / women / men / custom from the services this person can do."""
    skills = set(skill_ids)
    active = [row for row in services if row.is_active]
    all_ids = {row.id for row in active}
    women_ids = {row.id for row in active if (row.for_whom or "all") != "men"}
    men_ids = {row.id for row in active if (row.for_whom or "all") != "women"}
    if not skills or skills == all_ids:
        return "all"
    if women_ids and women_ids != all_ids and skills == women_ids:
        return "women"
    if men_ids and men_ids != all_ids and skills == men_ids:
        return "men"
    return "custom"


def serves_client(staff_audience: str | None, client_gender: str | None) -> bool:
    """Women-only staff take women clients. Men-only staff take men. All and custom take either."""
    if client_gender not in {"women", "men"}:
        return True
    audience = staff_audience or "all"
    if audience in {"all", "custom"}:
        return True
    return audience == client_gender


def booking_client_gender(
    *,
    explicit: str | None = None,
    customer_gender: str | None = None,
    service_audiences: list[str] | None = None,
) -> str | None:
    if explicit in {"women", "men"}:
        return explicit
    if customer_gender in {"women", "men"}:
        return customer_gender
    whos = {(item or "all") for item in (service_audiences or [])}
    if "women" in whos and "men" not in whos:
        return "women"
    if "men" in whos and "women" not in whos:
        return "men"
    return None


async def staff_client_audience(db: AsyncSession, staff_id: uuid.UUID, salon_id: uuid.UUID) -> str:
    profile = await db.scalar(select(StaffProfile).where(StaffProfile.user_id == staff_id))
    stored = (profile.client_audience if profile else None) or ""
    if stored in {"women", "men", "custom"}:
        return stored
    # Older rows default to all. Infer from skills so Women-only and Men-only staff still match.
    services = list(
        await db.scalars(select(Service).where(Service.salon_id == salon_id, Service.is_active.is_(True)))
    )
    skills = set(await db.scalars(select(StaffService.service_id).where(StaffService.user_id == staff_id)))
    return infer_client_audience(skills, services)


async def save_client_audience(db: AsyncSession, staff_id: uuid.UUID, audience: str) -> None:
    profile = await db.scalar(select(StaffProfile).where(StaffProfile.user_id == staff_id))
    if profile is None:
        profile = StaffProfile(user_id=staff_id)
        db.add(profile)
    profile.client_audience = audience if audience in {"all", "women", "men", "custom"} else "all"

