"""Staff service skills. First-time setup can skip expertise and still book."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Membership, Role, Salon, Service, StaffService, Tenant, User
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


async def grant_new_service_to_all_rounders(db: AsyncSession, salon: Salon, service_id: uuid.UUID) -> None:
    """If someone already does every other service, give them the new one too."""
    if not await salon_setup_open(db, salon):
        return
    other_ids = set(
        await db.scalars(
            select(Service.id).where(
                Service.salon_id == salon.id,
                Service.is_active.is_(True),
                Service.id != service_id,
            )
        )
    )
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
    for user_id, skills in owned.items():
        if service_id in skills:
            continue
        if not skills or (other_ids and other_ids <= skills):
            db.add(StaffService(user_id=user_id, service_id=service_id))
    await db.flush()


async def grant_setup_skills_for_salon_id(db: AsyncSession, salon_id: uuid.UUID) -> None:
    salon = await db.get(Salon, salon_id)
    if salon is not None:
        await grant_setup_skills(db, salon)
