"""Salon contact numbers collected from the Super Admin invite."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import Membership, Role, Salon, Tenant, User


def is_placeholder_phone(phone: str | None) -> bool:
    value = (phone or "").strip()
    if not value or value == "0000000000":
        return True
    return value == (get_settings().platform_admin_phone or "").strip()


async def salon_contact_phone(db: AsyncSession, salon: Salon, tenant: Tenant | None = None) -> str | None:
    if not is_placeholder_phone(salon.phone):
        return salon.phone
    if tenant is None:
        tenant = await db.get(Tenant, salon.tenant_id)
    if tenant and not is_placeholder_phone(tenant.phone):
        return tenant.phone
    owner_phone = await db.scalar(
        select(User.phone)
        .join(Membership, Membership.user_id == User.id)
        .where(
            Membership.salon_id == salon.id,
            User.role == Role.super_admin,
            User.is_active.is_(True),
            User.phone.is_not(None),
        )
        .limit(1)
    )
    if owner_phone and not is_placeholder_phone(owner_phone):
        return owner_phone
    return salon.phone or (tenant.phone if tenant else None)


async def apply_owner_phone_to_salons(db: AsyncSession, salon_ids: list[uuid.UUID], phone: str | None) -> None:
    if is_placeholder_phone(phone):
        return
    for salon_id in salon_ids:
        salon = await db.get(Salon, salon_id)
        if salon is None:
            continue
        if is_placeholder_phone(salon.phone):
            salon.phone = phone
        tenant = await db.get(Tenant, salon.tenant_id)
        if tenant and is_placeholder_phone(tenant.phone):
            tenant.phone = phone
