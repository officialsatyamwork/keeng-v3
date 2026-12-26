"""Clear a salon's setup data after its Super Admin is permanently deleted."""

from __future__ import annotations

import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Appointment,
    Campaign,
    CatalogueEvent,
    Customer,
    CustomerMembership,
    CustomerPackage,
    Invoice,
    InvoiceLine,
    MembershipPlan,
    Notice,
    Package,
    Product,
    Role,
    Salon,
    Service,
    ServiceCategory,
    Shift,
    StaffBreak,
    StaffLeave,
    StaffPayout,
    StaffService,
    Tenant,
    User,
    WhatsAppMessage,
    WhatsAppThread,
)
from app.services.entitlements import ensure_subscription, paid_active


async def salon_has_setup_before(db: AsyncSession, salon_id: uuid.UUID, before) -> bool:
    for model in (Service, ServiceCategory, Customer):
        found = await db.scalar(
            select(model.id).where(model.salon_id == salon_id, model.created_at < before).limit(1)
        )
        if found:
            return True
    return False


async def salon_has_super_admin(db: AsyncSession, salon_id: uuid.UUID) -> bool:
    salon = await db.get(Salon, salon_id)
    if salon is None:
        return False
    found = await db.scalar(
        select(User.id)
        .where(User.tenant_id == salon.tenant_id, User.role == Role.super_admin)
        .limit(1)
    )
    return found is not None


async def reset_tenant_onboarding(db: AsyncSession, tenant_id: uuid.UUID | None) -> None:
    if tenant_id is None:
        return
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        return
    sub = await ensure_subscription(db, tenant)
    if paid_active(sub):
        return
    sub.plan = "free"
    sub.trial_activated = False
    sub.status = "pending_trial"
    sub.prepaid = False
    sub.starts_at = None
    sub.expires_at = None
    await db.flush()


async def reset_salon_setup(db: AsyncSession, salon_ids: list[uuid.UUID]) -> None:
    ids = [salon_id for salon_id in salon_ids if salon_id]
    if not ids:
        return

    invoice_ids = select(Invoice.id).where(Invoice.salon_id.in_(ids))
    customer_ids = select(Customer.id).where(Customer.salon_id.in_(ids))
    service_ids = select(Service.id).where(Service.salon_id.in_(ids))

    await db.execute(delete(InvoiceLine).where(InvoiceLine.invoice_id.in_(invoice_ids)))
    await db.execute(delete(WhatsAppMessage).where(WhatsAppMessage.salon_id.in_(ids)))
    await db.execute(delete(WhatsAppThread).where(WhatsAppThread.salon_id.in_(ids)))
    await db.execute(delete(CatalogueEvent).where(CatalogueEvent.salon_id.in_(ids)))
    await db.execute(delete(Invoice).where(Invoice.salon_id.in_(ids)))
    await db.execute(delete(Appointment).where(Appointment.salon_id.in_(ids)))
    await db.execute(delete(CustomerPackage).where(CustomerPackage.customer_id.in_(customer_ids)))
    await db.execute(delete(CustomerMembership).where(CustomerMembership.customer_id.in_(customer_ids)))
    await db.execute(delete(Customer).where(Customer.salon_id.in_(ids)))
    await db.execute(delete(StaffService).where(StaffService.service_id.in_(service_ids)))
    await db.execute(delete(Service).where(Service.salon_id.in_(ids)))
    await db.execute(delete(Package).where(Package.salon_id.in_(ids)))
    await db.execute(delete(MembershipPlan).where(MembershipPlan.salon_id.in_(ids)))
    await db.execute(delete(ServiceCategory).where(ServiceCategory.salon_id.in_(ids)))
    await db.execute(delete(Product).where(Product.salon_id.in_(ids)))
    await db.execute(delete(Campaign).where(Campaign.salon_id.in_(ids)))
    await db.execute(delete(Notice).where(Notice.salon_id.in_(ids)))
    await db.execute(delete(StaffPayout).where(StaffPayout.salon_id.in_(ids)))
    await db.execute(delete(Shift).where(Shift.salon_id.in_(ids)))
    await db.execute(delete(StaffBreak).where(StaffBreak.salon_id.in_(ids)))
    await db.execute(delete(StaffLeave).where(StaffLeave.salon_id.in_(ids)))

    tenant_ids = set()
    for salon_id in ids:
        salon = await db.get(Salon, salon_id)
        if salon is not None:
            tenant_ids.add(salon.tenant_id)
    for tenant_id in tenant_ids:
        await reset_tenant_onboarding(db, tenant_id)
    await db.flush()
