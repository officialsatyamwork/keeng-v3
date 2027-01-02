"""Platform subscription actions, payment history, expiry, and reminder dispatch."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, NotFound
from app.models import (
    Notice,
    PlatformPayment,
    Role,
    Salon,
    SubscriptionReminder,
    Tenant,
    TenantSubscription,
    User,
)
from app.services.email import send_email, send_operations_expired, send_operations_reminder, send_operations_upgraded
from app.services.entitlements import (
    _money,
    ensure_subscription,
    get_config,
    paid_active,
    refresh_status,
    remaining_days,
    start_trial,
    trial_active,
)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


async def _tenant(db: AsyncSession, tenant_id: uuid.UUID) -> Tenant:
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None or (tenant.business_type or "").lower() == "platform":
        raise NotFound("Client not found")
    return tenant


async def _record_payment(
    db: AsyncSession,
    tenant_id: uuid.UUID,
    *,
    kind: str,
    amount: float,
    actor_id: uuid.UUID | None,
    note: str | None = None,
    status: str = "paid",
) -> PlatformPayment:
    row = PlatformPayment(
        tenant_id=tenant_id,
        kind=kind,
        amount=amount,
        status=status,
        note=note,
        actor_id=actor_id,
        paid_at=_now(),
    )
    db.add(row)
    await db.flush()
    return row


async def activate_paid(
    db: AsyncSession,
    tenant: Tenant,
    *,
    actor_id: uuid.UUID | None,
    kind: str = "activate",
    note: str | None = None,
) -> TenantSubscription:
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    now = _now()
    period = int(config.paid_period_days or 365)
    amount = _money(config.pro_plan_amount_y)
    sub.plan = "pro"
    sub.prepaid = True
    sub.prepaid_at = now
    sub.prepaid_amount = amount
    sub.starts_at = now
    sub.expires_at = now + timedelta(days=period)
    sub.suspended_at = None
    sub.cancelled_at = None
    sub.status = "active"
    tenant.license_plan = "pro"
    await _record_payment(db, tenant.id, kind=kind, amount=amount, actor_id=actor_id, note=note)
    await db.flush()
    await _notify_pro_active(db, tenant, sub, renewed=False)
    return sub


async def activate_growth(
    db: AsyncSession,
    tenant: Tenant,
    *,
    actor_id: uuid.UUID | None,
) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    refresh_status(sub)
    if not paid_active(sub):
        sub = await activate_paid(db, tenant, actor_id=actor_id, kind="activate", note="Growth")
    tenant.license_plan = "plus"
    await db.flush()
    return sub


async def renew_paid(db: AsyncSession, tenant: Tenant, *, actor_id: uuid.UUID | None) -> TenantSubscription:
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    refresh_status(sub)
    if sub.cancelled_at:
        raise AppError("Cancelled subscriptions must be activated again", code="subscription_cancelled")
    now = _now()
    period = int(config.paid_period_days or 365)
    base = _aware(sub.expires_at) if paid_active(sub) and _aware(sub.expires_at) and _aware(sub.expires_at) > now else now
    amount = _money(config.pro_plan_amount_y)
    sub.plan = "pro"
    sub.prepaid = True
    sub.prepaid_at = now
    sub.prepaid_amount = amount
    sub.starts_at = sub.starts_at or now
    sub.expires_at = base + timedelta(days=period)
    sub.suspended_at = None
    sub.status = "active"
    tenant.license_plan = "pro"
    await _record_payment(db, tenant.id, kind="renew", amount=amount, actor_id=actor_id)
    await db.flush()
    await _notify_pro_active(db, tenant, sub, renewed=True)
    return sub


async def downgrade_paid(db: AsyncSession, tenant: Tenant, *, actor_id: uuid.UUID | None) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    sub.plan = "free"
    sub.prepaid = False
    sub.suspended_at = None
    tenant.license_plan = "basic"
    refresh_status(sub)
    if trial_active(sub):
        sub.starts_at = sub.trial_started_at
        sub.expires_at = sub.trial_expires_at
    await _record_payment(db, tenant.id, kind="downgrade", amount=0, actor_id=actor_id, status="recorded")
    await db.flush()
    return sub


async def suspend_subscription(db: AsyncSession, tenant: Tenant, *, actor_id: uuid.UUID | None) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    sub.suspended_at = _now()
    sub.status = "suspended"
    await _record_payment(db, tenant.id, kind="suspend", amount=0, actor_id=actor_id, status="recorded")
    await db.flush()
    return sub


async def cancel_subscription(db: AsyncSession, tenant: Tenant, *, actor_id: uuid.UUID | None) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    sub.cancelled_at = _now()
    sub.suspended_at = None
    sub.plan = "free"
    sub.prepaid = False
    sub.status = "cancelled"
    tenant.license_plan = "basic"
    await _record_payment(db, tenant.id, kind="cancel", amount=0, actor_id=actor_id, status="recorded")
    await db.flush()
    return sub


async def upgrade_own_plan(db: AsyncSession, tenant: Tenant, *, actor_id: uuid.UUID | None) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    refresh_status(sub)
    if sub.suspended_at:
        raise AppError("This subscription is suspended. Ask the Platform Admin to restore it.", code="subscription_suspended")
    if paid_active(sub):
        raise AppError("This salon already has a paid subscription", code="already_paid")
    return await activate_paid(db, tenant, actor_id=actor_id, kind="upgrade", note="Salon upgrade")


async def activate_trial_for_tenant(db: AsyncSession, tenant: Tenant) -> TenantSubscription:
    sub = await ensure_subscription(db, tenant)
    refresh_status(sub)
    if paid_active(sub):
        raise AppError("This salon already has a paid subscription", code="already_paid")
    if sub.trial_activated and trial_active(sub):
        return sub
    if sub.trial_activated and not trial_active(sub):
        raise AppError("The Operations trial has already been used", code="trial_used")
    return await start_trial(db, tenant)


def payment_status(sub: TenantSubscription) -> str:
    status = refresh_status(sub)
    if status == "active":
        return "paid"
    if status == "trial":
        return "trial"
    if status == "pending_trial":
        return "unpaid"
    return "unpaid"


async def subscription_row(db: AsyncSession, tenant: Tenant) -> dict:
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    status = refresh_status(sub)
    admins = list(
        (
            await db.scalars(
                select(User)
                .where(
                    User.tenant_id == tenant.id,
                    User.role == Role.super_admin,
                    User.is_active.is_(True),
                    ~User.email.like("%@removed.invalid"),
                )
                .order_by(User.created_at, User.full_name)
            )
        ).all()
    )
    salons = list(await db.scalars(select(Salon).where(Salon.tenant_id == tenant.id).order_by(Salon.name)))
    admin = admins[0] if admins else None
    days = remaining_days(sub)
    kind = "paid" if paid_active(sub) or (sub.prepaid_at and status in {"active", "suspended", "expired"}) else "trial"
    if status == "pending_trial":
        kind = "trial"
    expiry = sub.expires_at if kind == "paid" and sub.expires_at else sub.trial_expires_at
    start = sub.starts_at if kind == "paid" and sub.starts_at else sub.trial_started_at
    return {
        "tenantId": tenant.id,
        "rowKey": str(tenant.id),
        "businessName": tenant.name,
        "salonName": tenant.name,
        "salonNames": [salon.name for salon in salons],
        "salons": [{"id": salon.id, "name": salon.name, "city": salon.city, "status": salon.status.value if hasattr(salon.status, "value") else str(salon.status)} for salon in salons],
        "superAdminName": admin.full_name if admin else tenant.name,
        "superAdminEmail": admin.email if admin else tenant.email,
        "superAdminPhone": admin.phone if admin else tenant.phone,
        "superAdminHex": admin.hex_code if admin else None,
        "superAdmins": (
            [{"name": admin.full_name, "email": admin.email, "phone": admin.phone, "hexCode": admin.hex_code}]
            if admin else []
        ),
        "plan": "pro" if paid_active(sub) else "free",
        "kind": kind,
        "paymentStatus": payment_status(sub),
        "purchaseDate": sub.prepaid_at,
        "startDate": start,
        "expiryDate": expiry,
        "status": status,
        "trialActive": trial_active(sub),
        "trialActivated": bool(sub.trial_activated),
        "remainingDays": days,
        "prepaid": bool(sub.prepaid),
        "amount": _money(sub.prepaid_amount if sub.prepaid_amount is not None else config.pro_plan_amount_y),
    }


async def list_subscription_rows(db: AsyncSession) -> list[dict]:
    tenants = [
        tenant
        for tenant in (await db.scalars(select(Tenant).order_by(Tenant.created_at))).all()
        if (tenant.business_type or "").lower() != "platform"
    ]
    return [await subscription_row(db, tenant) for tenant in tenants]


async def list_subscription_entries(db: AsyncSession) -> list[dict]:
    return await list_subscription_rows(db)


async def analytics(db: AsyncSession) -> dict:
    rows = await list_subscription_rows(db)
    paid = [row for row in rows if row["kind"] == "paid" and row["status"] == "active"]
    trials = [row for row in rows if row["status"] == "trial"]
    expired = [row for row in rows if row["status"] == "expired"]
    suspended = [row for row in rows if row["status"] == "suspended"]
    cancelled = [row for row in rows if row["status"] == "cancelled"]
    revenue = 0.0
    payments = (await db.scalars(select(PlatformPayment).where(PlatformPayment.status == "paid"))).all()
    for payment in payments:
        revenue += float(payment.amount or 0)
    return {
        "total": len(rows),
        "paidActive": len(paid),
        "trials": len(trials),
        "expired": len(expired),
        "suspended": len(suspended),
        "cancelled": len(cancelled),
        "pendingTrial": len([row for row in rows if row["status"] == "pending_trial"]),
        "revenue": revenue,
    }


async def payment_history(db: AsyncSession, tenant_id: uuid.UUID | None = None) -> list[dict]:
    stmt = select(PlatformPayment).order_by(PlatformPayment.created_at.desc())
    if tenant_id is not None:
        stmt = stmt.where(PlatformPayment.tenant_id == tenant_id)
    rows = (await db.scalars(stmt.limit(200))).all()
    return [
        {
            "id": row.id,
            "tenantId": row.tenant_id,
            "kind": row.kind,
            "amount": float(row.amount or 0),
            "status": row.status,
            "note": row.note,
            "paidAt": row.paid_at,
        }
        for row in rows
    ]


async def refresh_all_statuses(db: AsyncSession) -> int:
    changed = 0
    rows = (await db.scalars(select(TenantSubscription))).all()
    for sub in rows:
        before = sub.status
        refresh_status(sub)
        if sub.status != before:
            changed += 1
            tenant = await db.get(Tenant, sub.tenant_id)
            if tenant is not None and sub.status == "expired":
                tenant.license_plan = "basic"
    return changed


def _reminder_days(config) -> list[int]:
    raw = config.reminder_days or [7, 3, 1, 0]
    days = []
    for item in raw:
        try:
            days.append(int(item))
        except (TypeError, ValueError):
            continue
    return sorted(set(days), reverse=True)


def _calendar_days_left(end: datetime, now: datetime) -> int:
    return (end.date() - now.date()).days


async def _already_sent(db: AsyncSession, tenant_id, kind: str, offset: int, period_end: datetime) -> bool:
    existing = await db.scalar(
        select(SubscriptionReminder.id).where(
            SubscriptionReminder.tenant_id == tenant_id,
            SubscriptionReminder.kind == kind,
            SubscriptionReminder.offset_days == offset,
            SubscriptionReminder.period_end == period_end,
        )
    )
    return existing is not None


async def _desk_hex(db: AsyncSession, user: User) -> str | None:
    if user.role == Role.super_admin:
        return user.hex_code
    if user.sponsor_id:
        sponsor = await db.get(User, user.sponsor_id)
        if sponsor is not None:
            return sponsor.hex_code
    return None


async def _notify_tenant(
    db: AsyncSession,
    tenant: Tenant,
    title: str,
    body: str,
    *,
    expired_mail: dict | None = None,
    reminder_mail: dict | None = None,
    pro_mail: dict | None = None,
) -> None:
    users = list(
        (
            await db.scalars(
                select(User).where(
                    User.tenant_id == tenant.id,
                    User.is_active.is_(True),
                    User.role.in_([Role.super_admin, Role.platform_admin, Role.admin]),
                    User.password_hash.is_not(None),
                    ~User.email.like("%@removed.invalid"),
                )
            )
        ).all()
    )
    salon_id = await db.scalar(select(Salon.id).where(Salon.tenant_id == tenant.id).order_by(Salon.created_at))
    for user in users:
        db.add(Notice(user_id=user.id, salon_id=salon_id, kind="billing", title=title[:120], body=body))
        if not user.email:
            continue
        hex_code = await _desk_hex(db, user)
        if expired_mail is not None:
            await send_operations_expired(
                user.email,
                salon_name=expired_mail["salon_name"],
                trial_days=expired_mail["trial_days"],
                plan_label=expired_mail["plan_label"],
                expired_on=expired_mail["expired_on"],
                hex_code=hex_code,
            )
        elif reminder_mail is not None:
            await send_operations_reminder(
                user.email,
                salon_name=reminder_mail["salon_name"],
                days_left=reminder_mail["days_left"],
                trial_days=reminder_mail["trial_days"],
                plan_label=reminder_mail["plan_label"],
                expires_on=reminder_mail["expires_on"],
                paid=reminder_mail["paid"],
                hex_code=hex_code,
            )
        elif pro_mail is not None:
            await send_operations_upgraded(
                user.email,
                salon_name=pro_mail["salon_name"],
                amount=pro_mail["amount"],
                starts_on=pro_mail["starts_on"],
                expires_on=pro_mail["expires_on"],
                hex_code=hex_code,
                renewed=pro_mail["renewed"],
            )
        else:
            await send_email(user.email, title, body)
    await db.flush()


def _inr(amount: float) -> str:
    return f"₹{amount:,.0f}"


async def _notify_pro_active(
    db: AsyncSession,
    tenant: Tenant,
    sub: TenantSubscription,
    *,
    renewed: bool,
) -> None:
    amount = _inr(_money(sub.prepaid_amount))
    title = "Your Pro subscription has been renewed" if renewed else "Your salon is now on Pro"
    body = (
        f"{tenant.name} is on Pro. Operations, Inventory, and Business are available until "
        f"{sub.expires_at.date().isoformat() if sub.expires_at else 'the plan end date'}."
    )
    await _notify_tenant(
        db,
        tenant,
        title,
        body,
        pro_mail={
            "salon_name": tenant.name,
            "amount": amount,
            "starts_on": sub.starts_at,
            "expires_on": sub.expires_at,
            "renewed": renewed,
        },
    )


async def send_due_reminders(db: AsyncSession) -> int:
    config = await get_config(db)
    await refresh_all_statuses(db)
    sent = 0
    tenants = [
        tenant
        for tenant in (await db.scalars(select(Tenant))).all()
        if (tenant.business_type or "").lower() != "platform"
    ]
    before_days = _reminder_days(config)
    after_every = max(int(config.reminder_after_expiry_days or 1), 1)
    now = _now()
    for tenant in tenants:
        sub = await ensure_subscription(db, tenant, config=config)
        status = refresh_status(sub)
        if status not in {"active", "trial", "expired"}:
            continue
        paid_period = status == "active" or (status == "expired" and bool(sub.prepaid_at))
        end = _aware(sub.expires_at if paid_period and sub.expires_at else sub.trial_expires_at)
        if end is None:
            continue
        days_left = _calendar_days_left(end, now)
        kind = "paid" if paid_period else "trial"
        if days_left in before_days and days_left >= 0:
            if await _already_sent(db, tenant.id, kind, days_left, end):
                continue
            label = "subscription" if kind == "paid" else "Operations trial"
            if days_left == 0:
                title = f"Your {label} expires today"
                body = f"{tenant.name}: the {label} ends today. Catalogue stays available. Renew or purchase Pro to keep Operations."
            else:
                title = f"Your {label} expires in {days_left} day{'s' if days_left != 1 else ''}"
                body = f"{tenant.name}: {days_left} day{'s' if days_left != 1 else ''} left on the {label}. Catalogue stays available."
            await _notify_tenant(
                db,
                tenant,
                title,
                body,
                reminder_mail={
                    "salon_name": tenant.name,
                    "days_left": days_left,
                    "trial_days": int(config.trial_days_x or 14),
                    "plan_label": "Pro subscription" if kind == "paid" else f"{int(config.trial_days_x or 14)}-day Operations trial",
                    "expires_on": end,
                    "paid": kind == "paid",
                },
            )
            db.add(SubscriptionReminder(tenant_id=tenant.id, kind=kind, offset_days=days_left, period_end=end))
            sent += 1
        elif status == "expired" and days_left < 0:
            days_after = -days_left
            if days_after % after_every != 0:
                continue
            offset = -days_after
            if await _already_sent(db, tenant.id, kind, offset, end):
                continue
            title = "Your Operations Access Has Expired"
            body = (
                f"{tenant.name}: the trial or subscription ended {days_after} day{'s' if days_after != 1 else ''} ago. "
                "Catalogue stays available. Purchase or renew Pro to restore Operations."
            )
            await _notify_tenant(
                db,
                tenant,
                title,
                body,
                expired_mail={
                    "salon_name": tenant.name,
                    "trial_days": int(config.trial_days_x or 14),
                    "plan_label": "Pro subscription" if kind == "paid" else f"{int(config.trial_days_x or 14)}-day Operations trial",
                    "expired_on": end,
                },
            )
            db.add(SubscriptionReminder(tenant_id=tenant.id, kind=kind, offset_days=offset, period_end=end))
            sent += 1
    await db.flush()
    return sent


async def own_subscription_payload(db: AsyncSession, user: User) -> dict:
    if user.tenant_id is None:
        raise NotFound("Subscription not found")
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        raise NotFound("Subscription not found")
    from app.services.entitlements import subscription_payload

    payload = await subscription_payload(db, user)
    payload["payments"] = await payment_history(db, tenant.id)
    payload["businessName"] = tenant.name
    return payload
