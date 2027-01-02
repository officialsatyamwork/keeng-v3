"""Plan rules, trial expiry, and per-client feature-flag overrides.

Access is decided in one place:
1. A Platform Admin OFF override blocks the feature.
2. A Platform Admin ON override unlocks the feature even when the plan would lock it.
3. Otherwise Free/Pro + trial rules apply.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Forbidden
from app.models import (
    BillingConfig,
    Feature,
    Role,
    Tenant,
    TenantFeatureFlag,
    TenantSubscription,
    User,
)

DEFAULT_TRIAL_DAYS = 14
DEFAULT_PRO_AMOUNT = 4999.0

FEATURE_DEFS: list[tuple[str, str, str, str, int]] = [
    ("catalogue", "Catalogue", "catalogue", "Service catalogue and pricing", 10),
    ("operations", "Operations", "operations", "Appointments, customers, staff, and bills", 20),
    ("business", "Business", "business", "Inventory, membership, marketing, reports, branches, and settings", 30),
    ("dashboard", "Dashboard", "dashboard", "Today at a glance", 40),
    ("services", "Catalogue desk", "catalogue", "Desk catalogue editor", 50),
    ("appointments", "Appointments", "operations", "Bookings and live calendar", 60),
    ("calendar", "Calendar", "operations", "Chair calendar", 70),
    ("customers", "Customers", "operations", "Profiles, history and notes", 80),
    ("billing", "Bills", "operations", "GST invoices and payments", 90),
    ("staff", "Staff", "operations", "Profiles, shifts and commission", 100),
    ("inventory", "Inventory", "business", "Products and stock", 110),
    ("membership", "Membership", "business", "Memberships, packages, loyalty", 120),
    ("marketing", "Marketing", "business", "Reminders and campaigns", 130),
    ("whatsapp", "WhatsApp", "business", "Booking confirmation and WhatsApp messages", 135),
    ("reports", "Reports", "business", "Sales, staff and customer reports", 140),
    ("branches", "Branches", "business", "Salons and Super Admin access", 150),
    ("settings", "Settings", "business", "Team access, login invites, and password resets", 160),
    ("users", "Team", "business", "User invites and team management", 165),
    ("homeService", "Home service", "operations", "Customer home-visit requests", 170),
    ("wallet", "Wallet", "business", "Customer wallet and bonus credit", 180),
    ("loyalty", "Loyalty", "business", "Loyalty points", 190),
    ("packages", "Packages", "business", "Prepaid visit packages", 200),
]

FEATURE_GROUP = {key: group for key, _label, group, _desc, _order in FEATURE_DEFS}

# Paths that stay open for every signed-in role.
_SKIP_PREFIXES = (
    "/health",
    "/ready",
    "/api/v1/auth",
    "/api/v1/public",
    "/api/v1/platform",
    "/api/v1/webhooks",
    "/api/v1/uploads",
    "/api/v1/me/",
    "/api/v1/notifications",
    "/api/v1/subscription",
    "/api/v1/onboarding",
)


_ONBOARDING_FEATURES = {
    "operations",
    "appointments",
    "calendar",
    "customers",
    "staff",
    "users",
    "dashboard",
}

_PATH_FEATURES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"^/api/v1/service-categories"), "catalogue"),
    (re.compile(r"^/api/v1/services"), "catalogue"),
    (re.compile(r"^/api/v1/catalogue-report"), "catalogue"),
    (re.compile(r"^/api/v1/appointments"), "operations"),
    (re.compile(r"^/api/v1/customers/.+/wallet"), "business"),
    (re.compile(r"^/api/v1/customers"), "operations"),
    (re.compile(r"^/api/v1/staff"), "operations"),
    (re.compile(r"^/api/v1/invoices"), "operations"),
    (re.compile(r"^/api/v1/products"), "inventory"),
    (re.compile(r"^/api/v1/packages"), "business"),
    (re.compile(r"^/api/v1/offers"), "business"),
    (re.compile(r"^/api/v1/customer-packages"), "business"),
    (re.compile(r"^/api/v1/membership-plans"), "business"),
    (re.compile(r"^/api/v1/customer-memberships"), "business"),
    (re.compile(r"^/api/v1/campaigns"), "business"),
    (re.compile(r"^/api/v1/reports"), "business"),
    (re.compile(r"^/api/v1/whatsapp"), "whatsapp"),
    (re.compile(r"^/api/v1/settings"), "business"),
    (re.compile(r"^/api/v1/users"), "users"),
    (re.compile(r"^/api/v1/dashboard"), "dashboard"),
]


@dataclass
class AccessDecision:
    allowed: bool
    feature: str
    group: str
    reason: str
    message: str
    trial_days: int
    pro_amount: float
    plan: str
    prepaid: bool
    trial_active: bool


def _now() -> datetime:
    return datetime.now(UTC)


async def ensure_master_admin(db: AsyncSession) -> None:
    """Create the Keeng website owner when the bootstrap credentials are set and unused."""
    from sqlalchemy import func

    from app.core.config import get_settings
    from app.core.security import hash_password

    settings = get_settings()
    email = (settings.platform_admin_email or "").strip().lower()
    password = settings.platform_admin_password or ""
    if not email or not password or len(password) < 8:
        return
    existing = await db.scalar(select(User).where(func.lower(User.email) == email))
    if existing is not None:
        return
    phone = (settings.platform_admin_phone or "").strip() or None
    if phone and await db.scalar(select(User.id).where(User.phone == phone)):
        phone = None
    tenant = Tenant(
        name=settings.platform_admin_business_name or "Keeng",
        business_type="Platform",
        email=email,
        phone=phone,
        license_plan="pro",
    )
    db.add(tenant)
    await db.flush()
    owner = User(
        tenant_id=tenant.id,
        email=email,
        phone=phone,
        full_name=settings.platform_admin_name or "Platform Admin",
        password_hash=hash_password(password),
        role=Role.platform_admin,
        job_title="Website owner",
    )
    db.add(owner)
    await db.flush()
    await start_trial(db, tenant)
    sub = await db.get(TenantSubscription, tenant.id)
    if sub is not None:
        sub.plan = "pro"
        sub.prepaid = True
        sub.prepaid_at = _now()
        sub.prepaid_amount = _money((await get_config(db)).pro_plan_amount_y)


async def ensure_defaults(db: AsyncSession) -> BillingConfig:
    # Concurrent API workers can both miss the singleton row; ignore the loser.
    await db.execute(
        pg_insert(BillingConfig)
        .values(id=1, trial_days_x=DEFAULT_TRIAL_DAYS, pro_plan_amount_y=DEFAULT_PRO_AMOUNT)
        .on_conflict_do_nothing(index_elements=["id"])
    )
    config = await db.get(BillingConfig, 1)
    if config is None:
        raise RuntimeError("billing_config row 1 is missing after seed")
    feature_rows = [
        {
            "key": key,
            "label": label,
            "group_key": group,
            "description": desc,
            "sort_order": order,
        }
        for key, label, group, desc, order in FEATURE_DEFS
    ]
    feature_insert = pg_insert(Feature).values(feature_rows)
    await db.execute(
        feature_insert.on_conflict_do_update(
            index_elements=["key"],
            set_={
                "label": feature_insert.excluded.label,
                "group_key": feature_insert.excluded.group_key,
                "description": feature_insert.excluded.description,
                "sort_order": feature_insert.excluded.sort_order,
            },
        )
    )
    await db.flush()
    tenants = (await db.scalars(select(Tenant))).all()
    for tenant in tenants:
        await ensure_subscription(db, tenant, config=config)
    await ensure_master_admin(db)
    return config


async def get_config(db: AsyncSession) -> BillingConfig:
    config = await db.get(BillingConfig, 1)
    if config is None:
        config = await ensure_defaults(db)
    return config


async def ensure_subscription(
    db: AsyncSession, tenant: Tenant, *, config: BillingConfig | None = None
) -> TenantSubscription:
    row = await db.get(TenantSubscription, tenant.id)
    if row is not None:
        return row
    config = config or await get_config(db)
    start = tenant.created_at or _now()
    if start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    expires = tenant.trial_ends_at or (start + timedelta(days=int(config.trial_days_x)))
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    prepaid = (tenant.license_plan or "").lower() in {"pro", "plus"}
    row = TenantSubscription(
        tenant_id=tenant.id,
        plan="pro" if prepaid else "free",
        trial_started_at=start,
        trial_expires_at=expires,
        prepaid=prepaid,
        prepaid_at=_now() if prepaid else None,
        prepaid_amount=float(config.pro_plan_amount_y) if prepaid else None,
        trial_activated=True,
        status="active" if prepaid else ("trial" if expires > _now() else "expired"),
        starts_at=_now() if prepaid else start,
        expires_at=(_now() + timedelta(days=int(getattr(config, "paid_period_days", 365) or 365))) if prepaid else expires,
    )
    db.add(row)
    await db.flush()
    return row


async def start_trial(db: AsyncSession, tenant: Tenant) -> TenantSubscription:
    config = await get_config(db)
    start = _now()
    expires = start + timedelta(days=int(config.trial_days_x))
    tenant.trial_ends_at = expires
    tenant.license_plan = "basic"
    row = await db.get(TenantSubscription, tenant.id)
    if row is None:
        row = TenantSubscription(
            tenant_id=tenant.id,
            plan="free",
            trial_started_at=start,
            trial_expires_at=expires,
            prepaid=False,
            trial_activated=True,
            status="trial",
            starts_at=start,
            expires_at=expires,
        )
        db.add(row)
    else:
        row.plan = "free"
        row.trial_started_at = start
        row.trial_expires_at = expires
        row.prepaid = False
        row.prepaid_at = None
        row.prepaid_amount = None
        row.trial_activated = True
        row.status = "trial"
        row.starts_at = start
        row.expires_at = expires
        row.suspended_at = None
        row.cancelled_at = None
    await db.flush()
    return row


async def prepare_pending_trial(db: AsyncSession, tenant: Tenant) -> TenantSubscription:
    """Hold the 14-day clock until the salon owner finishes onboarding."""
    config = await get_config(db)
    start = _now()
    expires = start + timedelta(days=int(config.trial_days_x))
    tenant.license_plan = "basic"
    row = await db.get(TenantSubscription, tenant.id)
    if row is None:
        row = TenantSubscription(
            tenant_id=tenant.id,
            plan="free",
            trial_started_at=start,
            trial_expires_at=expires,
            prepaid=False,
            trial_activated=False,
            status="pending_trial",
            starts_at=None,
            expires_at=None,
        )
        db.add(row)
    elif not row.trial_activated and not paid_active(row):
        row.plan = "free"
        row.trial_activated = False
        row.status = "pending_trial"
        row.prepaid = False
        row.suspended_at = None
        row.cancelled_at = None
    await db.flush()
    return row


async def salon_onboarding_open(db: AsyncSession, user: User) -> bool:
    """True while a Super Admin still needs to finish first-time salon setup."""
    if user.role != Role.super_admin or user.tenant_id is None:
        return False
    if user.terms_accepted_at is None:
        return True
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        return False
    sub = await ensure_subscription(db, tenant)
    return not bool(sub.trial_activated)


async def is_master_admin(db: AsyncSession, user: User) -> bool:
    if user.role != Role.platform_admin or user.tenant_id is None:
        return False
    tenant = await db.get(Tenant, user.tenant_id)
    return bool(tenant and (tenant.business_type or "").lower() == "platform")


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def trial_active(sub: TenantSubscription, now: datetime | None = None) -> bool:
    if not getattr(sub, "trial_activated", True):
        return False
    if sub.suspended_at or sub.cancelled_at:
        return False
    now = now or _now()
    expires = _aware(sub.trial_expires_at)
    return bool(expires and now < expires)


def paid_active(sub: TenantSubscription, now: datetime | None = None) -> bool:
    if not (sub.plan == "pro" and sub.prepaid):
        return False
    if sub.suspended_at or sub.cancelled_at:
        return False
    now = now or _now()
    expires = _aware(sub.expires_at)
    if expires is None:
        return True
    return now < expires


def refresh_status(sub: TenantSubscription, now: datetime | None = None) -> str:
    now = now or _now()
    if sub.cancelled_at:
        sub.status = "cancelled"
    elif sub.suspended_at:
        sub.status = "suspended"
    elif paid_active(sub, now):
        sub.status = "active"
    elif not getattr(sub, "trial_activated", True):
        sub.status = "pending_trial"
    elif trial_active(sub, now):
        sub.status = "trial"
    else:
        sub.status = "expired"
        if sub.plan == "pro" and sub.prepaid and _aware(sub.expires_at) and now >= _aware(sub.expires_at):
            sub.prepaid = False
            sub.plan = "free"
    return sub.status


def remaining_days(sub: TenantSubscription, now: datetime | None = None) -> int | None:
    now = now or _now()
    end = None
    if paid_active(sub, now) or (sub.plan == "pro" and sub.prepaid):
        end = _aware(sub.expires_at)
    elif getattr(sub, "trial_activated", True):
        end = _aware(sub.trial_expires_at)
    if end is None:
        return None
    seconds = (end - now).total_seconds()
    if seconds <= 0:
        return 0
    return max(1, int((seconds + 86399) // 86400))


# Business-group features that are free during the 14-day trial.
# Staff & Commission (staff), Team & Access (settings), and Branches are
# operational necessities — restrict them only after the trial expires.
_TRIAL_FREE_BUSINESS = {"staff", "users"}


def _lapsed_paid_plan(sub: TenantSubscription) -> bool:
    """A finished paid period stays locked. A downgrade during an open paid window is not a lapse."""
    if not sub.prepaid_at or paid_active(sub):
        return False
    end = _aware(sub.expires_at)
    return bool(end and end <= _now())


def plan_allows(group: str, sub: TenantSubscription, feature: str = "") -> bool:
    if group in {"catalogue", "dashboard"}:
        return True
    if sub.suspended_at or sub.cancelled_at:
        return False
    pro = paid_active(sub)
    if group == "operations":
        if pro:
            return True
        # A lapsed paid plan does not fall back to leftover trial days.
        if _lapsed_paid_plan(sub):
            return False
        return trial_active(sub)
    if group == "business":
        # Staff & Commission, Settings, and Branches are free during the trial.
        if feature in _TRIAL_FREE_BUSINESS:
            if pro:
                return True
            if _lapsed_paid_plan(sub):
                return False
            return trial_active(sub)
        return pro
    return True


async def _overrides(db: AsyncSession, tenant_id: uuid.UUID) -> dict[str, bool]:
    rows = (
        await db.scalars(select(TenantFeatureFlag).where(TenantFeatureFlag.tenant_id == tenant_id))
    ).all()
    return {row.feature_key: bool(row.is_enabled) for row in rows}


def _money(value) -> float:
    return float(value or 0)


async def decide(db: AsyncSession, user: User, feature: str) -> AccessDecision:
    config = await get_config(db)
    group = FEATURE_GROUP.get(feature, feature)
    amount = _money(config.pro_plan_amount_y)
    days = int(config.trial_days_x)
    if user.role == Role.customer or user.tenant_id is None:
        return AccessDecision(True, feature, group, "customer", "", days, amount, "free", False, False)
    if await is_master_admin(db, user):
        return AccessDecision(True, feature, group, "master_admin", "", days, amount, "pro", True, False)

    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        return AccessDecision(True, feature, group, "no_tenant", "", days, amount, "free", False, False)
    sub = await ensure_subscription(db, tenant, config=config)
    refresh_status(sub)
    flags = await _overrides(db, tenant.id)
    trial_on = trial_active(sub)
    plan = "pro" if paid_active(sub) else "free"

    def blocked(reason: str, message: str) -> AccessDecision:
        return AccessDecision(False, feature, group, reason, message, days, amount, plan, sub.prepaid, trial_on)

    def allowed(reason: str) -> AccessDecision:
        return AccessDecision(True, feature, group, reason, "", days, amount, plan, sub.prepaid, trial_on)

    if flags.get(feature) is False or flags.get(group) is False:
        label = feature if flags.get(feature) is False else group
        return blocked("flag_off", f"{label.replace('_', ' ').title()} is turned off for this salon.")
    if flags.get(feature) is True or flags.get(group) is True:
        return allowed("flag_on")
    onboarding = (
        user.role == Role.super_admin
        and (user.terms_accepted_at is None or not bool(sub.trial_activated))
        and feature in _ONBOARDING_FEATURES
    )
    if onboarding:
        return allowed("onboarding")
    if plan_allows(group, sub, feature):
        return allowed("plan")
    if group == "operations" or (group == "business" and feature in _TRIAL_FREE_BUSINESS):
        if sub.suspended_at:
            return blocked("subscription_suspended", "This feature is locked because this subscription is suspended.")
        if sub.cancelled_at:
            return blocked("subscription_cancelled", "This feature is locked because this subscription is cancelled.")
        if not sub.trial_activated:
            return blocked("trial_pending", "Activate the trial to unlock this feature. Catalogue stays available.")
        return blocked(
            "trial_expired",
            f"Operations is locked after the {days}-day trial. Upgrade to the Pro Plan to restore it.",
        )
    if group == "business":
        label = {"inventory": "Inventory", "whatsapp": "WhatsApp"}.get(feature, "Business")
        return blocked(
            "pro_required",
            f"{label} is available on the Pro Plan.",
        )
    return blocked("locked", "This feature is locked for this salon.")


async def payroll_unlocked(db: AsyncSession, user: User) -> bool:
    """Month pay, commission, payouts, and payslips are Pro-only. Trial keeps staff names and roles."""
    if user.role == Role.customer or user.tenant_id is None:
        return False
    if await is_master_admin(db, user):
        return True
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        return False
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    refresh_status(sub)
    return paid_active(sub)


async def ensure_payroll(db: AsyncSession, user: User) -> None:
    if await payroll_unlocked(db, user):
        return
    raise Forbidden(
        "Payroll and commission are available on the Pro Plan.",
        code="pro_required",
        details={"feature": "staff", "group": "business", "reason": "pro_required"},
    )


async def ensure_feature(db: AsyncSession, user: User, feature: str) -> AccessDecision:
    decision = await decide(db, user, feature)
    if not decision.allowed:
        raise Forbidden(
            decision.message,
            code=decision.reason,
            details={
                "feature": decision.feature,
                "group": decision.group,
                "reason": decision.reason,
                "trialDays": decision.trial_days,
                "proPlanAmount": decision.pro_amount,
                "plan": decision.plan,
            },
        )
    return decision


def feature_for_request(method: str, path: str) -> str | None:
    if any(path == prefix or path.startswith(prefix) for prefix in _SKIP_PREFIXES):
        return None
    if path.startswith("/api/v1/salons"):
        if method.upper() in {"GET", "PATCH"}:
            return None
        # Logo replace is salon identity, same as catalogue hours and phone.
        if method.upper() == "POST" and path.rstrip("/").endswith("/logo"):
            return None
        return "business"
    for pattern, feature in _PATH_FEATURES:
        if pattern.search(path):
            return feature
    return None


async def enforce_request(db: AsyncSession, user: User, method: str, path: str) -> None:
    feature = feature_for_request(method, path)
    if feature:
        await ensure_feature(db, user, feature)


async def access_map(db: AsyncSession, user: User) -> dict[str, dict]:
    out = {}
    for key, _label, group, _desc, _order in FEATURE_DEFS:
        decision = await decide(db, user, key)
        out[key] = {
            "allowed": decision.allowed,
            "group": group,
            "reason": decision.reason,
            "message": decision.message,
        }
    return out


async def subscription_payload(db: AsyncSession, user: User) -> dict | None:
    if user.tenant_id is None:
        return None
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        return None
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    status = refresh_status(sub)
    days_left = remaining_days(sub)
    return {
        "plan": "pro" if paid_active(sub) else "free",
        "licensePlan": (tenant.license_plan or "basic").lower(),
        "prepaid": bool(sub.prepaid) and paid_active(sub),
        "status": status,
        "trialDays": int(config.trial_days_x),
        "proPlanAmount": _money(config.pro_plan_amount_y),
        "trialActivated": bool(sub.trial_activated),
        "trialStartedAt": sub.trial_started_at,
        "trialExpiresAt": sub.trial_expires_at,
        "trialActive": trial_active(sub),
        "startsAt": sub.starts_at if paid_active(sub) else (sub.trial_started_at or sub.starts_at),
        "expiresAt": sub.expires_at if paid_active(sub) else (sub.trial_expires_at or sub.expires_at),
        "remainingDays": days_left,
        "paymentStatus": "paid" if paid_active(sub) else ("unpaid" if status != "trial" else "trial"),
        "catalogueLifetime": True,
        "message": _status_message(sub, days_left, _money(config.pro_plan_amount_y)),
    }


def _status_message(sub: TenantSubscription, days_left: int | None, amount: float) -> str:
    status = sub.status
    if status == "pending_trial":
        return "Activate the 14-day trial to unlock appointments, customers, staff, commission, and bills. Catalogue stays free."
    if status == "trial":
        left = 0 if days_left is None else max(days_left, 0)
        return f"Free trial: {left} day{'s' if left != 1 else ''} remaining. Staff, Team, and Branches are included. Payroll and commission are on the Pro Plan. Catalogue stays free."
    if status == "active":
        left = 0 if days_left is None else max(days_left, 0)
        return f"Pro subscription is active. {left} day{'s' if left != 1 else ''} remaining."
    if status == "suspended":
        return "This subscription is suspended. Catalogue stays available. Ask the Platform Admin to restore access."
    if status == "cancelled":
        return "This subscription is cancelled. Catalogue stays available. Purchase Pro to restore access."
    return f"The trial or subscription has ended. Prepay ₹{amount:.0f} to restore Operations. Catalogue stays available."


async def tenant_allows(db: AsyncSession, tenant: Tenant | None, feature: str) -> bool:
    if tenant is None:
        return True
    config = await get_config(db)
    sub = await ensure_subscription(db, tenant, config=config)
    refresh_status(sub)
    flags = await _overrides(db, tenant.id)
    group = FEATURE_GROUP.get(feature, feature)
    if flags.get(feature) is False or flags.get(group) is False:
        return False
    if flags.get(feature) is True or flags.get(group) is True:
        return True
    return plan_allows(group, sub, feature)


async def resolved_legacy_flags(db: AsyncSession, user: User) -> dict[str, bool]:
    """Keep the existing homeService/wallet/... keys in /auth/me."""
    keys = ("homeService", "wallet", "loyalty", "membership", "packages")
    out = {}
    for key in keys:
        out[key] = (await decide(db, user, key)).allowed
    return out
