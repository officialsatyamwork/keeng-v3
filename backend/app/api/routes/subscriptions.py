"""Salon-scoped subscription status. Each tenant sees only its own plan."""

from fastapi import APIRouter, Request

from app.api.deps import DB, CurrentUser, client_ip
from app.core.errors import Forbidden, NotFound
from app.models import Role, Tenant
from app.services.audit import audit
from app.services.entitlements import is_master_admin
from app.services.subscriptions import activate_trial_for_tenant, own_subscription_payload, upgrade_own_plan

router = APIRouter(prefix="/subscription", tags=["subscription"])


@router.get("")
async def get_own_subscription(user: CurrentUser, db: DB) -> dict:
    if await is_master_admin(db, user):
        raise Forbidden("Platform Admin manages subscriptions from Subscription Management")
    return await own_subscription_payload(db, user)


@router.post("/trial/activate")
async def activate_own_trial(user: CurrentUser, request: Request, db: DB) -> dict:
    if user.role not in {Role.super_admin, Role.platform_admin}:
        raise Forbidden("Only the Super Admin can activate the Operations trial")
    if await is_master_admin(db, user):
        raise Forbidden("Platform Admin does not use a salon trial")
    if user.tenant_id is None:
        raise NotFound("Subscription not found")
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        raise NotFound("Subscription not found")
    await activate_trial_for_tenant(db, tenant)
    audit(
        db,
        actor=user,
        action="subscription.trial_activate",
        target_type="tenant",
        target_id=tenant.id,
        ip=client_ip(request),
    )
    return await own_subscription_payload(db, user)


@router.post("/upgrade")
async def upgrade_own_subscription(user: CurrentUser, request: Request, db: DB) -> dict:
    if user.role not in {Role.super_admin, Role.platform_admin}:
        raise Forbidden("Only the Super Admin can upgrade this salon plan")
    if await is_master_admin(db, user):
        raise Forbidden("Platform Admin manages subscriptions from Subscription Management")
    if user.tenant_id is None:
        raise NotFound("Subscription not found")
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        raise NotFound("Subscription not found")
    await upgrade_own_plan(db, tenant, actor_id=user.id)
    audit(
        db,
        actor=user,
        action="subscription.upgrade",
        target_type="tenant",
        target_id=tenant.id,
        ip=client_ip(request),
    )
    return await own_subscription_payload(db, user)
