"""Platform Admin store archive grouped by Super Admin account."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Membership, Role, Salon, SalonStatus, Tenant, User
from app.services.entitlements import ensure_subscription, paid_active, refresh_status

BRANCH_TEAM = {Role.admin, Role.manager, Role.employee, Role.staff}


def _status_value(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


async def list_store_archive(db: AsyncSession) -> list[dict]:
    tenants = {
        tenant.id: tenant
        for tenant in (await db.scalars(select(Tenant).order_by(Tenant.created_at))).all()
        if (tenant.business_type or "").lower() != "platform"
    }
    if not tenants:
        return []

    salons = list(
        (
            await db.scalars(
                select(Salon)
                .where(Salon.tenant_id.in_(list(tenants)), Salon.status == SalonStatus.active)
                .order_by(Salon.name)
            )
        ).all()
    )
    admins = list(
        (
            await db.scalars(
                select(User)
                .where(
                    User.tenant_id.in_(list(tenants)),
                    User.role == Role.super_admin,
                    User.is_active.is_(True),
                    ~User.email.like("%@removed.invalid"),
                )
                .order_by(User.created_at, User.full_name)
            )
        ).all()
    )
    admin_by_id = {admin.id: admin for admin in admins}
    salon_admin: dict[uuid.UUID, User] = {}
    if admins:
        memberships = (
            await db.execute(
                select(Membership.salon_id, Membership.user_id).where(Membership.user_id.in_(list(admin_by_id)))
            )
        ).all()
        for salon_id, user_id in memberships:
            if salon_id not in salon_admin and user_id in admin_by_id:
                salon_admin[salon_id] = admin_by_id[user_id]

    employees_by_salon: dict[uuid.UUID, list[dict]] = {salon.id: [] for salon in salons}
    if salons:
        team_rows = (
            await db.execute(
                select(User, Membership.salon_id)
                .join(Membership, Membership.user_id == User.id)
                .where(
                    Membership.salon_id.in_([salon.id for salon in salons]),
                    User.role.in_(BRANCH_TEAM),
                    User.is_active.is_(True),
                    ~User.email.like("%@removed.invalid"),
                )
                .order_by(User.full_name, User.email)
            )
        ).all()
        for user, salon_id in team_rows:
            employees_by_salon.setdefault(salon_id, []).append({
                "id": user.id,
                "name": user.full_name,
                "email": user.email,
                "role": user.role.value if hasattr(user.role, "value") else str(user.role),
                "hexCode": user.hex_code,
                "jobTitle": user.job_title,
            })

    subscriptions = {}
    for tenant in tenants.values():
        sub = await ensure_subscription(db, tenant)
        status = refresh_status(sub)
        subscriptions[tenant.id] = {
            "plan": "pro" if paid_active(sub) else "free",
            "status": status,
            "renewalAt": sub.expires_at if paid_active(sub) and sub.expires_at else sub.trial_expires_at,
        }

    groups: dict[str, dict] = {}
    order: list[str] = []

    def group_for(admin: User | None, tenant: Tenant) -> dict:
        if admin is not None:
            key = f"sa:{admin.id}"
            if key not in groups:
                groups[key] = {
                    "id": str(admin.id),
                    "groupKey": key,
                    "superAdminId": admin.id,
                    "tenantId": tenant.id,
                    "superAdminName": admin.full_name,
                    "superAdminEmail": admin.email,
                    "superAdminHex": admin.hex_code,
                    "businessName": tenant.name,
                    "branches": [],
                }
                order.append(key)
            return groups[key]
        key = f"tenant:{tenant.id}"
        if key not in groups:
            groups[key] = {
                "id": str(tenant.id),
                "groupKey": key,
                "superAdminId": None,
                "tenantId": tenant.id,
                "superAdminName": tenant.name,
                "superAdminEmail": tenant.email,
                "superAdminHex": None,
                "businessName": tenant.name,
                "branches": [],
            }
            order.append(key)
        return groups[key]

    for salon in salons:
        tenant = tenants.get(salon.tenant_id)
        if tenant is None:
            continue
        group = group_for(salon_admin.get(salon.id), tenant)
        employees = employees_by_salon.get(salon.id, [])
        sub = subscriptions[tenant.id]
        group["branches"].append({
            "id": salon.id,
            "name": salon.name,
            "city": salon.city,
            "address": salon.address,
            "phone": salon.phone,
            "status": _status_value(salon.status),
            "employeeCount": len(employees),
            "employees": employees,
            "plan": sub["plan"],
            "subscriptionStatus": sub["status"],
            "renewalAt": sub["renewalAt"],
        })

    items = []
    for key in order:
        group = groups[key]
        tenant = tenants[group["tenantId"]]
        sub = subscriptions[tenant.id]
        employee_ids = {employee["id"] for branch in group["branches"] for employee in branch["employees"]}
        items.append({
            **group,
            "branchCount": len(group["branches"]),
            "employeeCount": len(employee_ids),
            "plan": sub["plan"],
            "subscriptionStatus": sub["status"],
            "renewalAt": sub["renewalAt"],
        })
    return items
