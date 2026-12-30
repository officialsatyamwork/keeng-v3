"""Salon Super Admin onboarding progress, demo sample data, and trial start."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser, client_ip
from app.core.errors import AppError, Forbidden, NotFound
from app.models import Appointment, Customer, Membership, Notice, Role, Salon, Service, ServiceCategory, StaffProfile, StaffService, Tenant, User
from app.schemas import Camel
from app.services.access import accessible_salon_ids, require_role
from app.services.audit import audit
from app.services.entitlements import ensure_subscription, refresh_status
from app.services.salon_reset import reset_salon_setup, salon_has_setup_before
from app.services.staff_skills import infer_client_audience
from app.services.subscriptions import activate_trial_for_tenant

router = APIRouter(prefix="/onboarding", tags=["onboarding"])

DEMO_CUSTOMER_NAME = "Demo Customer"
DEMO_CUSTOMER_NOTE = "Demo customer — sample profile for onboarding. Not a real client."


FIRST_STEP = 3
LAST_STEP = 8
STAFF_STEP = 4
CATALOGUE_STEP = 5
MAX_STAFF_COUNT = 50


class OnboardingDraftIn(Camel):
    step: int | None = Field(default=None, ge=3, le=8)
    draft: dict | None = None


class DemoCustomerIn(Camel):
    salon_id: uuid.UUID


class OnboardingCompleteIn(Camel):
    accepted_terms: bool = False


def _require_owner(user: User) -> None:
    require_role(user, Role.super_admin)
    if user.tenant_id is None:
        raise Forbidden("No salon is linked to this account")


async def _salon_for(db: DB, user: User) -> Salon:
    ids = await accessible_salon_ids(db, user)
    if not ids:
        raise NotFound("Salon not found")
    salon = await db.get(Salon, ids[0])
    if salon is None:
        raise NotFound("Salon not found")
    return salon


async def _unique_demo_phone(db: DB) -> str:
    for n in range(1, 10000):
        phone = f"90000{n:05d}"
        taken_customer = await db.scalar(select(Customer.id).where(Customer.phone == phone).limit(1))
        taken_user = await db.scalar(select(User.id).where(User.phone == phone))
        if taken_customer is None and taken_user is None:
            return phone
    raise AppError("Could not allocate a demo phone number", code="demo_phone")


async def _staff_rows(db: DB, salon: Salon) -> list[dict]:
    people = (
        await db.scalars(
            select(User)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.salon_id == salon.id,
                User.is_active.is_(True),
                User.role.in_([Role.staff, Role.employee, Role.manager]),
            )
            .order_by(User.full_name)
        )
    ).all()
    ids = [person.id for person in people]
    skill_rows = (
        await db.execute(
            select(StaffService.user_id, StaffService.service_id)
            .join(Service, Service.id == StaffService.service_id)
            .where(StaffService.user_id.in_(ids or []), Service.salon_id == salon.id)
        )
    ).all() if ids else []
    skill_map: dict = {person.id: [] for person in people}
    for user_id, service_id in skill_rows:
        skill_map[user_id].append(str(service_id))
    salon_services = list(
        await db.scalars(select(Service).where(Service.salon_id == salon.id, Service.is_active.is_(True)))
    )
    profiles = {
        row.user_id: row
        for row in (
            await db.scalars(select(StaffProfile).where(StaffProfile.user_id.in_(ids or [])))
        ).all()
    } if ids else {}
    out = []
    for person in people:
        profile = profiles.get(person.id)
        stored = profile.client_audience if profile else ""
        skill_ids = [uuid.UUID(item) for item in skill_map.get(person.id, [])]
        audience = stored if stored in {"women", "men", "custom"} else infer_client_audience(skill_ids, salon_services)
        out.append(
            {
                "id": str(person.id),
                "fullName": person.full_name,
                "phone": person.phone,
                "role": person.role.value,
                "serviceIds": skill_map.get(person.id, []),
                "clientAudience": audience,
            }
        )
    return out


async def _customer_rows(db: DB, salon: Salon) -> list[dict]:
    rows = (
        await db.scalars(
            select(Customer).where(Customer.salon_id == salon.id).order_by(Customer.full_name)
        )
    ).all()
    return [
        {
            "id": str(row.id),
            "fullName": row.full_name,
            "phone": row.phone,
            "gender": row.gender,
            "isDemo": bool(row.is_demo),
        }
        for row in rows
    ]


async def _category_rows(db: DB, salon: Salon) -> list[dict]:
    rows = (
        await db.scalars(
            select(ServiceCategory)
            .where(ServiceCategory.salon_id == salon.id, ServiceCategory.is_active.is_(True))
            .order_by(ServiceCategory.sort_order, ServiceCategory.name)
        )
    ).all()
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "sortOrder": row.sort_order,
        }
        for row in rows
    ]


async def _service_rows(db: DB, salon: Salon) -> list[dict]:
    rows = (
        await db.scalars(
            select(Service)
            .where(Service.salon_id == salon.id, Service.is_active.is_(True))
            .order_by(Service.name)
        )
    ).all()
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "durationMinutes": row.duration_minutes,
            "price": float(row.price),
            "category": row.category,
            "categoryId": str(row.category_id) if row.category_id else None,
            "forWhom": row.for_whom or "all",
        }
        for row in rows
    ]


async def _demo_appointment(db: DB, salon: Salon) -> dict | None:
    rows = (
        await db.scalars(
            select(Appointment)
            .where(Appointment.salon_id == salon.id, Appointment.is_demo.is_(True))
            .order_by(Appointment.starts_at)
        )
    ).all()
    if not rows:
        return None
    row = rows[0]
    customer = await db.get(Customer, row.customer_id)
    staff = await db.get(User, row.staff_user_id) if row.staff_user_id else None
    names = []
    for item in rows:
        service = await db.get(Service, item.service_id)
        if service and service.name not in names:
            names.append(service.name)
    return {
        "id": str(row.id),
        "customerId": str(row.customer_id),
        "customerName": customer.full_name if customer else "Demo Customer",
        "serviceId": str(row.service_id),
        "serviceName": ", ".join(names),
        "staffUserId": str(row.staff_user_id) if row.staff_user_id else None,
        "staffName": staff.full_name if staff else None,
        "startsAt": row.starts_at.isoformat(),
        "isDemo": True,
    }


async def _has_demo_data(db: DB, salon: Salon) -> bool:
    demo_customer = await db.scalar(
        select(func.count()).select_from(Customer).where(Customer.salon_id == salon.id, Customer.is_demo.is_(True))
    )
    demo_appt = await db.scalar(
        select(func.count()).select_from(Appointment).where(Appointment.salon_id == salon.id, Appointment.is_demo.is_(True))
    )
    return bool((demo_customer or 0) + (demo_appt or 0))


def _staff_count(draft: dict | None) -> int:
    raw = (draft or {}).get("staffCount")
    try:
        count = int(raw)
    except (TypeError, ValueError):
        return 0
    if count < 1:
        return 0
    return min(count, MAX_STAFF_COUNT)


async def _unassigned_services(db: DB, salon: Salon) -> list[str]:
    services = list(
        await db.scalars(
            select(Service)
            .where(Service.salon_id == salon.id, Service.is_active.is_(True))
            .order_by(Service.name)
        )
    )
    if not services:
        return []
    assigned = set(
        await db.scalars(
            select(StaffService.service_id)
            .join(Service, Service.id == StaffService.service_id)
            .join(User, User.id == StaffService.user_id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Service.salon_id == salon.id,
                Membership.salon_id == salon.id,
                User.is_active.is_(True),
                User.role.in_([Role.staff, Role.employee, Role.manager]),
            )
        )
    )
    return [row.name for row in services if row.id not in assigned]


async def _setup_issues(db: DB, user: User, salon: Salon) -> dict:
    staff = await _staff_rows(db, salon)
    services = await _service_rows(db, salon)
    count = _staff_count(user.onboarding_draft)
    unassigned = await _unassigned_services(db, salon)
    return {
        "staffCount": count,
        "staffAdded": len(staff),
        "serviceCount": len(services),
        "unassignedServices": unassigned,
    }


def _assert_staff_ready(issues: dict) -> None:
    count = issues["staffCount"]
    if count < 1:
        raise AppError("Enter how many staff members work at your salon", code="staff_count_required")
    if issues["staffAdded"] < count:
        missing = count - issues["staffAdded"]
        raise AppError(
            f"Add all {count} staff members before continuing. {missing} still needed.",
            code="staff_incomplete",
        )


def _assert_services_assigned(issues: dict) -> None:
    if issues["serviceCount"] < 1:
        raise AppError("Add at least one service before continuing", code="services_required")
    names = issues["unassignedServices"]
    if names:
        raise AppError(
            "Some services are not assigned to any staff member. Please assign at least one staff member to the following services: "
            + ", ".join(names)
            + ".",
            code="services_unassigned",
            details={"unassignedServices": names, "step": CATALOGUE_STEP},
        )


async def _payload(db: DB, user: User) -> dict:
    salon = await _salon_for(db, user)
    tenant = await db.get(Tenant, user.tenant_id)
    sub = await ensure_subscription(db, tenant) if tenant else None
    status = refresh_status(sub) if sub else None
    step = user.onboarding_step or FIRST_STEP
    issues = await _setup_issues(db, user, salon)
    return {
        "step": step,
        "draft": user.onboarding_draft or {},
        "salonId": str(salon.id),
        "salonName": salon.name,
        "staff": await _staff_rows(db, salon),
        "customers": await _customer_rows(db, salon),
        "services": await _service_rows(db, salon),
        "categories": await _category_rows(db, salon),
        "demoAppointment": await _demo_appointment(db, salon),
        "hasDemoData": await _has_demo_data(db, salon),
        "termsAccepted": user.terms_accepted_at is not None,
        "trialActivated": bool(sub.trial_activated) if sub else False,
        "trialStatus": status,
        "trialStartedAt": sub.trial_started_at.isoformat() if sub and sub.trial_activated else None,
        "trialExpiresAt": sub.trial_expires_at.isoformat() if sub and sub.trial_activated else None,
        **issues,
    }


@router.get("")
async def get_onboarding(user: CurrentUser, db: DB) -> dict:
    _require_owner(user)
    if user.terms_accepted_at is None:
        salon = await _salon_for(db, user)
        if await salon_has_setup_before(db, salon.id, user.created_at):
            await reset_salon_setup(db, [salon.id])
            user.onboarding_step = FIRST_STEP
            user.onboarding_draft = None
            await db.flush()
    return await _payload(db, user)


@router.patch("")
async def save_onboarding(body: OnboardingDraftIn, user: CurrentUser, db: DB) -> dict:
    _require_owner(user)
    if body.draft is not None:
        current = dict(user.onboarding_draft or {})
        current.update(body.draft)
        if "staffCount" in current:
            current["staffCount"] = _staff_count(current)
        user.onboarding_draft = current
    salon = await _salon_for(db, user)
    issues = await _setup_issues(db, user, salon)
    if body.step is not None:
        next_step = body.step
        current_step = user.onboarding_step or FIRST_STEP
        if next_step > current_step:
            if next_step > FIRST_STEP and issues["staffCount"] < 1:
                raise AppError("Enter how many staff members work at your salon", code="staff_count_required")
            if next_step > STAFF_STEP:
                _assert_staff_ready(issues)
            if next_step > CATALOGUE_STEP:
                _assert_services_assigned(issues)
        user.onboarding_step = next_step
    await db.flush()
    return await _payload(db, user)


@router.post("/demo-customer")
async def ensure_demo_customer(body: DemoCustomerIn, user: CurrentUser, db: DB) -> dict:
    _require_owner(user)
    salon = await _salon_for(db, user)
    if salon.id != body.salon_id:
        raise Forbidden("You can only add a demo customer to your salon")
    existing = await db.scalar(
        select(Customer).where(Customer.salon_id == salon.id, Customer.is_demo.is_(True)).limit(1)
    )
    if existing is None:
        existing = Customer(
            tenant_id=salon.tenant_id,
            salon_id=salon.id,
            full_name=DEMO_CUSTOMER_NAME,
            phone=await _unique_demo_phone(db),
            notes=DEMO_CUSTOMER_NOTE,
            is_demo=True,
        )
        db.add(existing)
        await db.flush()
    return {
        "id": str(existing.id),
        "fullName": existing.full_name,
        "phone": existing.phone,
        "isDemo": True,
    }


@router.get("/demo-data")
async def demo_data_status(user: CurrentUser, db: DB) -> dict:
    require_role(user, Role.super_admin, Role.admin, Role.manager)
    salon = await _salon_for(db, user)
    return {"hasDemoData": await _has_demo_data(db, salon), "salonId": str(salon.id)}


@router.delete("/demo-data")
async def remove_demo_data(user: CurrentUser, request: Request, db: DB) -> dict:
    require_role(user, Role.super_admin)
    salon = await _salon_for(db, user)
    demo_appts = (
        await db.scalars(select(Appointment).where(Appointment.salon_id == salon.id, Appointment.is_demo.is_(True)))
    ).all()
    for row in demo_appts:
        await db.delete(row)
    await db.flush()
    demo_customers = (
        await db.scalars(select(Customer).where(Customer.salon_id == salon.id, Customer.is_demo.is_(True)))
    ).all()
    removed_customers = 0
    for row in demo_customers:
        leftover = await db.scalar(select(func.count()).select_from(Appointment).where(Appointment.customer_id == row.id))
        if leftover:
            row.is_demo = False
            continue
        await db.delete(row)
        removed_customers += 1
    audit(
        db,
        actor=user,
        action="onboarding.remove_demo_data",
        target_type="salon",
        target_id=salon.id,
        ip=client_ip(request),
    )
    await db.flush()
    return {"removedAppointments": len(demo_appts), "removedCustomers": removed_customers, "hasDemoData": False}


@router.post("/complete")
async def complete_onboarding(body: OnboardingCompleteIn, user: CurrentUser, request: Request, db: DB) -> dict:
    _require_owner(user)
    tenant = await db.get(Tenant, user.tenant_id)
    if tenant is None:
        raise NotFound("Subscription not found")
    if user.terms_accepted_at is None and not body.accepted_terms:
        raise AppError("Please accept the Keeng terms to continue", code="terms_required")
    salon = await _salon_for(db, user)
    issues = await _setup_issues(db, user, salon)
    _assert_staff_ready(issues)
    _assert_services_assigned(issues)
    if user.terms_accepted_at is None:
        user.terms_accepted_at = datetime.now(UTC)
        audit(db, actor=user, action="auth.accept_terms", target_type="user", target_id=user.id, ip=client_ip(request))
    sub = await ensure_subscription(db, tenant)
    already_active = bool(sub.trial_activated)
    await activate_trial_for_tenant(db, tenant)
    user.onboarding_step = LAST_STEP
    existing_notice = await db.scalar(
        select(Notice.id).where(
            Notice.user_id == user.id,
            Notice.title == "Trial activated",
        ).limit(1)
    )
    if existing_notice is None:
        db.add(
            Notice(
                user_id=user.id,
                salon_id=salon.id,
                kind="change",
                title="Trial activated",
                body="Your 14-day free trial is now active. Welcome to Keeng.",
            )
        )
    audit(
        db,
        actor=user,
        action="onboarding.complete",
        target_type="tenant",
        target_id=tenant.id,
        meta={"alreadyActive": already_active},
        ip=client_ip(request),
    )
    await db.flush()
    payload = await _payload(db, user)
    payload["alreadyActive"] = already_active
    return payload
