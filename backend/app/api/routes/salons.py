import uuid

from fastapi import APIRouter, Query, Request, status
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser, client_ip
from app.core.errors import Forbidden
from app.models import TEAM_ROLES, Membership, Role, Salon, SalonStatus, Tenant, User
from app.schemas import PublicSalonOut, SalonCreateIn, SalonOut, SalonUpdateIn
from app.services.access import accessible_salon_ids, can_view_revenue, ensure_salon_access, require_role
from app.services.money import appointments_by_salon, revenue_by_salon
from app.services.audit import audit

router = APIRouter(prefix="/salons", tags=["salons"])
public_router = APIRouter(prefix="/public", tags=["public"])


async def _staff_counts(db: DB, salon_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not salon_ids:
        return {}
    rows = await db.execute(
        select(Membership.salon_id, func.count())
        .join(User, User.id == Membership.user_id)
        .where(Membership.salon_id.in_(salon_ids), User.role.in_(TEAM_ROLES), User.is_active.is_(True))
        .group_by(Membership.salon_id)
    )
    return {sid: n for sid, n in rows.all()}


def _out(
    salon: Salon,
    staff: int,
    show_revenue: bool,
    revenue: float = 0,
    appointments: int = 0,
    *,
    tenant: Tenant | None = None,
    branch_count: int | None = None,
) -> SalonOut:
    plan = None
    renewal = None
    business_name = None
    if tenant is not None:
        plan = (tenant.license_plan or "basic").lower()
        if plan not in {"basic", "pro", "plus"}:
            plan = "basic"
        renewal = tenant.trial_ends_at
        business_name = tenant.name
    return SalonOut(
        id=salon.id,
        name=salon.name,
        city=salon.city,
        address=salon.address,
        phone=salon.phone,
        status=salon.status,
        logo_url=salon.logo_url,
        staff=staff,
        appointments=appointments,
        revenue=revenue if show_revenue else None,
        created_at=salon.created_at,
        hex_code=None,
        business_name=business_name,
        license_plan=plan,
        renewal_at=renewal,
        branch_count=branch_count,
    )


@router.get("", response_model=list[SalonOut])
async def list_salons(user: CurrentUser, db: DB, include_inactive: bool = Query(True, alias="includeInactive")) -> list[SalonOut]:
    require_role(user, Role.platform_admin, Role.super_admin, Role.admin, Role.manager, Role.employee, Role.staff)
    ids = await accessible_salon_ids(db, user, include_inactive=include_inactive)
    if not ids:
        return []
    salons = (await db.scalars(select(Salon).where(Salon.id.in_(ids)).order_by(Salon.created_at))).all()
    counts = await _staff_counts(db, ids)
    show = can_view_revenue(user)
    booked = await appointments_by_salon(db, ids)
    earned = await revenue_by_salon(db, ids) if show else {}
    tenant = await db.get(Tenant, user.tenant_id) if user.tenant_id else None
    branch_count = len(ids)
    return [
        _out(
            s,
            counts.get(s.id, 0),
            show,
            earned.get(s.id, 0),
            booked.get(s.id, 0),
            tenant=tenant,
            branch_count=branch_count,
        )
        for s in salons
    ]


@router.post("", response_model=SalonOut, status_code=status.HTTP_201_CREATED)
async def create_salon(body: SalonCreateIn, user: CurrentUser, request: Request, db: DB) -> SalonOut:
    require_role(user, Role.platform_admin, Role.super_admin)
    if user.role == Role.super_admin and user.branch_limit is not None:
        current = len(await accessible_salon_ids(db, user))
        if current >= user.branch_limit:
            raise Forbidden(f"This account can have {user.branch_limit} branch{'es' if user.branch_limit != 1 else ''}")
    salon = Salon(tenant_id=user.tenant_id, **body.model_dump())
    db.add(salon)
    await db.flush()
    if user.role != Role.platform_admin:
        db.add(Membership(user_id=user.id, salon_id=salon.id, granted_by_id=user.id))
        await db.flush()
    await db.refresh(salon)
    audit(db, actor=user, action="salon.create", target_type="salon", target_id=salon.id, ip=client_ip(request))
    tenant = await db.get(Tenant, user.tenant_id) if user.tenant_id else None
    return _out(salon, 0, True, tenant=tenant)


@router.get("/{salon_id}", response_model=SalonOut)
async def get_salon(salon_id: uuid.UUID, user: CurrentUser, db: DB) -> SalonOut:
    salon = await ensure_salon_access(db, user, salon_id)
    counts = await _staff_counts(db, [salon.id])
    show = can_view_revenue(user)
    earned = await revenue_by_salon(db, [salon.id]) if show else {}
    booked = await appointments_by_salon(db, [salon.id])
    tenant = await db.get(Tenant, user.tenant_id) if user.tenant_id else None
    return _out(salon, counts.get(salon.id, 0), show, earned.get(salon.id, 0), booked.get(salon.id, 0), tenant=tenant)


@router.patch("/{salon_id}", response_model=SalonOut)
async def update_salon(salon_id: uuid.UUID, body: SalonUpdateIn, user: CurrentUser, request: Request, db: DB) -> SalonOut:
    require_role(user, Role.platform_admin, Role.super_admin, Role.admin)
    salon = await ensure_salon_access(db, user, salon_id)
    data = body.model_dump(exclude_unset=True)
    if "status" in data and user.role != Role.platform_admin:
        raise Forbidden("Only the owner can open or close a salon")
    for k, v in data.items():
        if v is not None:
            setattr(salon, k, v)
    await db.flush()
    await db.refresh(salon)
    audit(
        db,
        actor=user,
        action="salon.update",
        target_type="salon",
        target_id=salon.id,
        meta={k: str(v) for k, v in data.items()},
        ip=client_ip(request),
    )
    counts = await _staff_counts(db, [salon.id])
    earned = await revenue_by_salon(db, [salon.id])
    booked = await appointments_by_salon(db, [salon.id])
    tenant = await db.get(Tenant, user.tenant_id) if user.tenant_id else None
    return _out(salon, counts.get(salon.id, 0), True, earned.get(salon.id, 0), booked.get(salon.id, 0), tenant=tenant)


@router.delete("/{salon_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deactivate_salon(salon_id: uuid.UUID, user: CurrentUser, request: Request, db: DB) -> None:
    """Soft delete: the salon is marked inactive so its history is kept."""
    require_role(user, Role.platform_admin)
    salon = await ensure_salon_access(db, user, salon_id)
    salon.status = SalonStatus.inactive
    audit(db, actor=user, action="salon.deactivate", target_type="salon", target_id=salon.id, ip=client_ip(request))


@public_router.get("/salons", response_model=list[PublicSalonOut])
async def public_salons(
    db: DB,
    city: str | None = Query(None, max_length=80),
    q: str | None = Query(None, max_length=100),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
) -> list[PublicSalonOut]:
    """Every active salon, for customers browsing where to book."""
    stmt = select(Salon, Tenant.name).join(Tenant, Tenant.id == Salon.tenant_id).where(Salon.status == SalonStatus.active)
    if city:
        stmt = stmt.where(func.lower(Salon.city) == city.lower())
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(Salon.name).like(like) | func.lower(Tenant.name).like(like))
    rows = (await db.execute(stmt.order_by(Salon.name).offset(offset).limit(limit))).all()
    return [
        PublicSalonOut(id=s.id, name=s.name, city=s.city, address=s.address, phone=s.phone, business_name=tname)
        for s, tname in rows
    ]
