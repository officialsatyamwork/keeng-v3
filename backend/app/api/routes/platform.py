"""Platform Admin billing config and per-client feature flags.

Every endpoint here is restricted to the Keeng Platform Admin.
"""

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Query, Request
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser, client_ip
from app.core.config import get_settings
from app.core.errors import Forbidden, NotFound
from app.models import AuditLog, Feature, Membership, Role, Salon, Tenant, TenantFeatureFlag, User
from app.schemas import (
    BillingConfigIn,
    BillingConfigOut,
    PricingContactOut,
    ClientFlagOut,
    ClientFlagsIn,
    ClientFlagsOut,
    PlatformClientOut,
    PlatformClientSalonOut,
)
from app.services.audit import audit
from app.services.entitlements import (
    ensure_defaults,
    ensure_subscription,
    get_config,
    is_master_admin,
    trial_active,
)
from app.services.store_archive import list_store_archive
from app.services.subscriptions import (
    activate_growth,
    activate_paid,
    analytics,
    cancel_subscription,
    downgrade_paid,
    list_subscription_entries,
    list_subscription_rows,
    payment_history,
    renew_paid,
    send_due_reminders,
    suspend_subscription,
    _tenant,
)

router = APIRouter(prefix="/platform", tags=["platform"])
public_router = APIRouter(prefix="/public", tags=["public"])


async def _require_master(db: DB, user: CurrentUser) -> None:
    if not await is_master_admin(db, user):
        raise Forbidden("Only the Platform Admin can manage plans and feature flags")


@router.get("/billing-config", response_model=BillingConfigOut)
async def get_billing_config(user: CurrentUser, db: DB) -> BillingConfigOut:
    await _require_master(db, user)
    config = await get_config(db)
    return _billing_out(config)


def _billing_out(config) -> BillingConfigOut:
    days = config.reminder_days if isinstance(config.reminder_days, list) else [7, 3, 1, 0]
    return BillingConfigOut(
        trial_days_x=config.trial_days_x,
        pro_plan_amount_y=float(config.pro_plan_amount_y),
        reminder_days=[int(day) for day in days],
        reminder_after_expiry_days=int(config.reminder_after_expiry_days or 1),
        paid_period_days=int(config.paid_period_days or 365),
        sales_whatsapp=config.sales_whatsapp or "",
        sales_email=config.sales_email or "hello@keeng.in",
        pricing_cta_mode=config.pricing_cta_mode if config.pricing_cta_mode in {"form", "whatsapp", "both"} else "both",
    )


async def _sales_whatsapp(db: DB, config) -> str:
    saved = "".join(ch for ch in (config.sales_whatsapp or "") if ch.isdigit())
    if saved:
        return saved
    settings = get_settings()
    email = (settings.platform_admin_email or "").strip().lower()
    if email:
        master = await db.scalar(select(User).where(func.lower(User.email) == email))
        phone = "".join(ch for ch in ((master.phone if master else "") or "") if ch.isdigit())
        if phone:
            return phone
    return "".join(ch for ch in (settings.platform_admin_phone or "") if ch.isdigit())


async def _contact_out(db: DB, config) -> PricingContactOut:
    out = _billing_out(config)
    return PricingContactOut(
        sales_whatsapp=await _sales_whatsapp(db, config),
        sales_email=out.sales_email,
        pricing_cta_mode=out.pricing_cta_mode,
    )


@public_router.get("/pricing-contact", response_model=PricingContactOut)
async def get_pricing_contact(db: DB) -> PricingContactOut:
    return await _contact_out(db, await get_config(db))


@router.put("/billing-config", response_model=BillingConfigOut)
async def update_billing_config(body: BillingConfigIn, user: CurrentUser, request: Request, db: DB) -> BillingConfigOut:
    await _require_master(db, user)
    config = await get_config(db)
    config.trial_days_x = body.trial_days_x
    config.pro_plan_amount_y = body.pro_plan_amount_y
    if body.reminder_days is not None:
        cleaned = sorted({int(day) for day in body.reminder_days if 0 <= int(day) <= 90}, reverse=True)
        config.reminder_days = cleaned or [7, 3, 1, 0]
    if body.reminder_after_expiry_days is not None:
        config.reminder_after_expiry_days = body.reminder_after_expiry_days
    if body.paid_period_days is not None:
        config.paid_period_days = body.paid_period_days
    if body.sales_whatsapp is not None:
        config.sales_whatsapp = "".join(ch for ch in body.sales_whatsapp if ch.isdigit() or ch == "+")[:20]
    if body.sales_email is not None:
        config.sales_email = body.sales_email.strip() or "hello@keeng.in"
    if body.pricing_cta_mode is not None:
        config.pricing_cta_mode = body.pricing_cta_mode
    config.updated_by = user.id
    config.updated_at = datetime.now(UTC)
    audit(
        db,
        actor=user,
        action="platform.billing_config",
        target_type="billing_config",
        target_id="1",
        meta={
            "trialDaysX": body.trial_days_x,
            "proPlanAmountY": body.pro_plan_amount_y,
            "reminderDays": config.reminder_days,
            "reminderAfterExpiryDays": config.reminder_after_expiry_days,
            "paidPeriodDays": config.paid_period_days,
        },
        ip=client_ip(request),
    )
    return _billing_out(config)


def _client_plan(tenant: Tenant, sub) -> str:
    if not (sub.plan == "pro" and sub.prepaid):
        return "free"
    if (tenant.license_plan or "").lower() in {"plus", "elite"}:
        return "plus"
    return "pro"


def _salon_out(salon: Salon) -> PlatformClientSalonOut:
    return PlatformClientSalonOut(
        id=salon.id,
        name=salon.name,
        city=salon.city,
        status=salon.status.value if hasattr(salon.status, "value") else str(salon.status),
    )


async def _client_out(
    db: DB,
    tenant: Tenant,
    *,
    client_id: uuid.UUID,
    name: str,
    email: str | None,
    hex_code: str | None,
    salons: list[Salon],
) -> PlatformClientOut:
    sub = await ensure_subscription(db, tenant)
    return PlatformClientOut(
        id=client_id,
        tenant_id=tenant.id,
        name=name,
        email=email,
        hex_code=hex_code,
        plan=_client_plan(tenant, sub),
        prepaid=bool(sub.prepaid),
        trial_started_at=sub.trial_started_at,
        trial_expires_at=sub.trial_expires_at,
        trial_active=trial_active(sub),
        salons=[_salon_out(salon) for salon in salons],
    )


@router.get("/clients", response_model=list[PlatformClientOut])
async def list_clients(user: CurrentUser, db: DB) -> list[PlatformClientOut]:
    await _require_master(db, user)
    await ensure_defaults(db)
    tenants = {
        tenant.id: tenant
        for tenant in (await db.scalars(select(Tenant).order_by(Tenant.created_at))).all()
        if (tenant.business_type or "").lower() != "platform"
    }
    admins = []
    if tenants:
        admins = list(
            (
                await db.scalars(
                    select(User)
                    .where(
                        User.role == Role.super_admin,
                        User.is_active.is_(True),
                        User.tenant_id.in_(list(tenants)),
                        ~User.email.like("%@removed.invalid"),
                    )
                    .order_by(User.full_name, User.email)
                )
            ).all()
        )
    out = []
    tenants_with_admin = set()
    for admin in admins:
        tenant = tenants.get(admin.tenant_id)
        if tenant is None:
            continue
        salon_ids = list(
            await db.scalars(select(Membership.salon_id).where(Membership.user_id == admin.id))
        )
        salons = []
        if salon_ids:
            salons = list(
                await db.scalars(select(Salon).where(Salon.id.in_(salon_ids)).order_by(Salon.name))
            )
        tenants_with_admin.add(tenant.id)
        out.append(
            await _client_out(
                db,
                tenant,
                client_id=admin.id,
                name=admin.full_name,
                email=admin.email,
                hex_code=admin.hex_code,
                salons=salons,
            )
        )
    for tenant in tenants.values():
        if tenant.id in tenants_with_admin:
            continue
        salons = list(
            await db.scalars(select(Salon).where(Salon.tenant_id == tenant.id).order_by(Salon.created_at))
        )
        out.append(
            await _client_out(
                db,
                tenant,
                client_id=tenant.id,
                name=tenant.name,
                email=tenant.email,
                hex_code=None,
                salons=salons,
            )
        )
    return out


@router.get("/store-archive")
async def store_archive(user: CurrentUser, db: DB) -> dict:
    await _require_master(db, user)
    await ensure_defaults(db)
    return {"items": await list_store_archive(db)}


@router.post("/clients/{tenant_id}/activate-pro", response_model=PlatformClientOut)
async def activate_pro(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> PlatformClientOut:
    await _require_master(db, user)
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise NotFound("Client not found")
    await activate_paid(db, tenant, actor_id=user.id, kind="activate")
    audit(
        db,
        actor=user,
        action="platform.activate_pro",
        target_type="tenant",
        target_id=tenant.id,
        meta={"amount": float((await get_config(db)).pro_plan_amount_y)},
        ip=client_ip(request),
    )
    salons = list(await db.scalars(select(Salon).where(Salon.tenant_id == tenant.id).order_by(Salon.created_at)))
    return await _client_out(
        db,
        tenant,
        client_id=tenant.id,
        name=tenant.name,
        email=tenant.email,
        hex_code=None,
        salons=salons,
    )


@router.post("/clients/{tenant_id}/activate-growth", response_model=PlatformClientOut)
async def activate_growth_plan(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> PlatformClientOut:
    await _require_master(db, user)
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise NotFound("Client not found")
    await activate_growth(db, tenant, actor_id=user.id)
    audit(
        db,
        actor=user,
        action="platform.activate_growth",
        target_type="tenant",
        target_id=tenant.id,
        ip=client_ip(request),
    )
    salons = list(await db.scalars(select(Salon).where(Salon.tenant_id == tenant.id).order_by(Salon.created_at)))
    return await _client_out(
        db,
        tenant,
        client_id=tenant.id,
        name=tenant.name,
        email=tenant.email,
        hex_code=None,
        salons=salons,
    )


@router.post("/clients/{tenant_id}/deactivate-pro", response_model=PlatformClientOut)
async def deactivate_pro(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> PlatformClientOut:
    await _require_master(db, user)
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise NotFound("Client not found")
    await downgrade_paid(db, tenant, actor_id=user.id)
    audit(db, actor=user, action="platform.deactivate_pro", target_type="tenant", target_id=tenant.id, ip=client_ip(request))
    salons = list(await db.scalars(select(Salon).where(Salon.tenant_id == tenant.id).order_by(Salon.created_at)))
    return await _client_out(
        db,
        tenant,
        client_id=tenant.id,
        name=tenant.name,
        email=tenant.email,
        hex_code=None,
        salons=salons,
    )


async def _flags_out(db: DB, tenant: Tenant) -> ClientFlagsOut:
    await ensure_defaults(db)
    features = (await db.scalars(select(Feature).order_by(Feature.sort_order, Feature.key))).all()
    overrides = {
        row.feature_key: row
        for row in (await db.scalars(select(TenantFeatureFlag).where(TenantFeatureFlag.tenant_id == tenant.id))).all()
    }
    items = []
    for feature in features:
        row = overrides.get(feature.key)
        items.append(
            ClientFlagOut(
                feature_key=feature.key,
                label=feature.label,
                group_key=feature.group_key,
                description=feature.description,
                is_enabled=None if row is None else bool(row.is_enabled),
                override=row is not None,
                updated_by=row.updated_by if row else None,
                updated_at=row.updated_at if row else None,
            )
        )
    sub = await ensure_subscription(db, tenant)
    return ClientFlagsOut(
        tenant_id=tenant.id,
        tenant_name=tenant.name,
        plan=_client_plan(tenant, sub),
        flags=items,
    )


@router.get("/clients/{tenant_id}/flags", response_model=ClientFlagsOut)
async def get_client_flags(tenant_id: uuid.UUID, user: CurrentUser, db: DB) -> ClientFlagsOut:
    await _require_master(db, user)
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise NotFound("Client not found")
    return await _flags_out(db, tenant)


@router.put("/clients/{tenant_id}/flags", response_model=ClientFlagsOut)
async def update_client_flags(
    tenant_id: uuid.UUID, body: ClientFlagsIn, user: CurrentUser, request: Request, db: DB
) -> ClientFlagsOut:
    await _require_master(db, user)
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise NotFound("Client not found")
    await ensure_defaults(db)
    known = set((await db.scalars(select(Feature.key))).all())
    existing = {
        row.feature_key: row
        for row in (await db.scalars(select(TenantFeatureFlag).where(TenantFeatureFlag.tenant_id == tenant.id))).all()
    }
    now = datetime.now(UTC)
    for item in body.flags:
        if item.feature_key not in known:
            raise NotFound(f"Unknown feature {item.feature_key}")
        row = existing.get(item.feature_key)
        if item.is_enabled is None:
            if row is not None:
                await db.delete(row)
            continue
        if row is None:
            db.add(
                TenantFeatureFlag(
                    tenant_id=tenant.id,
                    feature_key=item.feature_key,
                    is_enabled=item.is_enabled,
                    updated_by=user.id,
                    updated_at=now,
                )
            )
        else:
            row.is_enabled = item.is_enabled
            row.updated_by = user.id
            row.updated_at = now
    audit(
        db,
        actor=user,
        action="platform.feature_flags",
        target_type="tenant",
        target_id=tenant.id,
        ip=client_ip(request),
    )
    await db.flush()
    return await _flags_out(db, tenant)


@router.get("/features", response_model=list[ClientFlagOut])
async def list_features(user: CurrentUser, db: DB) -> list[ClientFlagOut]:
    await _require_master(db, user)
    await ensure_defaults(db)
    features = (await db.scalars(select(Feature).order_by(Feature.sort_order, Feature.key))).all()
    return [
        ClientFlagOut(
            feature_key=f.key,
            label=f.label,
            group_key=f.group_key,
            description=f.description,
            is_enabled=None,
            override=False,
        )
        for f in features
    ]


@router.get("/subscriptions")
async def list_subscriptions(
    user: CurrentUser,
    db: DB,
    q: str | None = Query(None),
    status: str | None = Query(None),
    kind: str | None = Query(None),
) -> dict:
    await _require_master(db, user)
    await ensure_defaults(db)
    rows = await list_subscription_entries(db)
    needle = (q or "").strip().lower()
    if needle:
        rows = [
            row
            for row in rows
            if needle in (row["businessName"] or "").lower()
            or needle in (row.get("salonName") or "").lower()
            or needle in (row["superAdminName"] or "").lower()
            or needle in (row["superAdminEmail"] or "").lower()
            or any(needle in (name or "").lower() for name in row["salonNames"])
        ]
    if status:
        rows = [row for row in rows if row["status"] == status]
    if kind in {"trial", "paid"}:
        rows = [row for row in rows if row["kind"] == kind]
    return {"items": rows, "analytics": await analytics(db)}


@router.get("/subscriptions/analytics")
async def subscription_analytics(user: CurrentUser, db: DB) -> dict:
    await _require_master(db, user)
    return await analytics(db)


@router.get("/subscriptions/payments")
async def subscription_payments(user: CurrentUser, db: DB, tenantId: uuid.UUID | None = Query(None)) -> list[dict]:
    await _require_master(db, user)
    return await payment_history(db, tenantId)


@router.get("/subscriptions/audit")
async def subscription_audit(user: CurrentUser, db: DB) -> list[dict]:
    await _require_master(db, user)
    rows = (
        await db.scalars(
            select(AuditLog)
            .where(AuditLog.action.like("platform.%"))
            .order_by(AuditLog.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "id": row.id,
            "action": row.action,
            "targetId": row.target_id,
            "meta": row.meta,
            "createdAt": row.created_at,
        }
        for row in rows
        if row.action.startswith("platform.")
        and any(token in row.action for token in ("pro", "subscription", "billing", "trial"))
    ]


async def _run_subscription_action(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB, action: str) -> dict:
    await _require_master(db, user)
    tenant = await _tenant(db, tenant_id)
    if action == "activate":
        await activate_paid(db, tenant, actor_id=user.id, kind="activate")
    elif action == "upgrade":
        await activate_paid(db, tenant, actor_id=user.id, kind="upgrade")
    elif action == "renew":
        await renew_paid(db, tenant, actor_id=user.id)
    elif action == "downgrade":
        await downgrade_paid(db, tenant, actor_id=user.id)
    elif action == "suspend":
        await suspend_subscription(db, tenant, actor_id=user.id)
    elif action == "cancel":
        await cancel_subscription(db, tenant, actor_id=user.id)
    else:
        raise NotFound("Unknown subscription action")
    audit(
        db,
        actor=user,
        action=f"platform.subscription_{action}",
        target_type="tenant",
        target_id=tenant.id,
        ip=client_ip(request),
    )
    rows = await list_subscription_rows(db)
    return next(row for row in rows if row["tenantId"] == tenant.id)


@router.post("/subscriptions/{tenant_id}/activate")
async def activate_subscription(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "activate")


@router.post("/subscriptions/{tenant_id}/upgrade")
async def upgrade_subscription(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "upgrade")


@router.post("/subscriptions/{tenant_id}/renew")
async def renew_subscription(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "renew")


@router.post("/subscriptions/{tenant_id}/downgrade")
async def downgrade_subscription(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "downgrade")


@router.post("/subscriptions/{tenant_id}/suspend")
async def suspend_subscription_route(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "suspend")


@router.post("/subscriptions/{tenant_id}/cancel")
async def cancel_subscription_route(tenant_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> dict:
    return await _run_subscription_action(tenant_id, user, request, db, "cancel")


@router.post("/subscriptions/run-reminders")
async def run_subscription_reminders(user: CurrentUser, db: DB) -> dict:
    await _require_master(db, user)
    sent = await send_due_reminders(db)
    return {"sent": sent}
