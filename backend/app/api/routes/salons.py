import uuid

from fastapi import APIRouter, Query, Request, status
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser, client_ip
from app.core.errors import AppError, Forbidden, NotFound
from app.models import TEAM_ROLES, Membership, Offer, OfferService, Package, PackageService, Role, Salon, SalonStatus, Service, ServiceCategory, Tenant, User
from app.schemas import (
    PublicCatalogueCategory,
    PublicCatalogueOffer,
    PublicCatalogueOut,
    PublicCataloguePackage,
    PublicCatalogueSalon,
    PublicCatalogueService,
    PublicSalonOut,
    SalonCreateIn,
    SalonLogoIn,
    SalonOut,
    SalonUpdateIn,
)
from app.services.access import accessible_salon_ids, can_view_revenue, ensure_salon_access, is_website_owner, require_role
from app.services.ids import catalogue_salt_ok, parse_catalogue_token
from app.services.phones import salon_contact_phone
from app.services.slugs import assign_salon_slug
from app.services.money import appointments_by_salon, revenue_by_salon
from app.services.audit import audit
from app.services.uploads import save_salon_logo_data_url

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
        opens_at=salon.opens_at,
        closes_at=salon.closes_at,
        closed_weekdays=list(salon.closed_weekdays or []),
        closed_dates=list(salon.closed_dates or []),
        catalogue_bg=salon.catalogue_bg,
        offers_home_service=bool(salon.offers_home_service),
        status=salon.status,
        logo_url=salon.logo_url,
        staff=staff,
        appointments=appointments,
        revenue=revenue if show_revenue else None,
        created_at=salon.created_at,
        tenant_id=salon.tenant_id,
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
    tenants = {
        t.id: t
        for t in (await db.scalars(select(Tenant).where(Tenant.id.in_({s.tenant_id for s in salons})))).all()
    }
    branch_count = len(ids)
    return [
        _out(
            s,
            counts.get(s.id, 0),
            show,
            earned.get(s.id, 0),
            booked.get(s.id, 0),
            tenant=tenants.get(s.tenant_id),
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
    tenant_id = user.tenant_id
    if await is_website_owner(db, user):
        if body.tenant_id is None:
            from app.services.entitlements import prepare_pending_trial

            tenant = Tenant(
                name=body.name,
                business_type="Salon",
                phone=body.phone,
                address=body.address,
            )
            db.add(tenant)
            await db.flush()
            await prepare_pending_trial(db, tenant)
            tenant_id = tenant.id
        else:
            tenant = await db.get(Tenant, body.tenant_id)
            if tenant is None or (tenant.business_type or "").lower() == "platform":
                raise NotFound("Business not found")
            tenant_id = tenant.id
    payload = body.model_dump(exclude={"tenant_id"})
    payload["closed_weekdays"] = payload.get("closed_weekdays") or []
    payload["closed_dates"] = payload.get("closed_dates") or []
    salon = Salon(tenant_id=tenant_id, **payload)
    await assign_salon_slug(db, salon)
    db.add(salon)
    await db.flush()
    if user.role != Role.platform_admin:
        db.add(Membership(user_id=user.id, salon_id=salon.id, granted_by_id=user.id))
        await db.flush()
    await db.refresh(salon)
    audit(db, actor=user, action="salon.create", target_type="salon", target_id=salon.id, ip=client_ip(request))
    tenant = await db.get(Tenant, tenant_id) if tenant_id else None
    return _out(salon, 0, True, tenant=tenant)


@router.get("/{salon_id}", response_model=SalonOut)
async def get_salon(salon_id: uuid.UUID, user: CurrentUser, db: DB) -> SalonOut:
    salon = await ensure_salon_access(db, user, salon_id)
    counts = await _staff_counts(db, [salon.id])
    show = can_view_revenue(user)
    earned = await revenue_by_salon(db, [salon.id]) if show else {}
    booked = await appointments_by_salon(db, [salon.id])
    tenant = await db.get(Tenant, salon.tenant_id)
    return _out(salon, counts.get(salon.id, 0), show, earned.get(salon.id, 0), booked.get(salon.id, 0), tenant=tenant)


@router.post("/{salon_id}/logo", response_model=SalonOut)
async def upload_salon_logo(salon_id: uuid.UUID, body: SalonLogoIn, user: CurrentUser, request: Request, db: DB) -> SalonOut:
    """Replace this salon's logo. The file is stored under uploads/salons/{salon_id}.*."""
    require_role(user, Role.platform_admin)
    salon = await ensure_salon_access(db, user, salon_id)
    salon.logo_url = save_salon_logo_data_url(body.logo_data_url, salon_id=salon.id)
    await db.flush()
    await db.refresh(salon)
    audit(
        db,
        actor=user,
        action="salon.logo",
        target_type="salon",
        target_id=salon.id,
        ip=client_ip(request),
    )
    counts = await _staff_counts(db, [salon.id])
    earned = await revenue_by_salon(db, [salon.id])
    booked = await appointments_by_salon(db, [salon.id])
    tenant = await db.get(Tenant, salon.tenant_id)
    return _out(salon, counts.get(salon.id, 0), True, earned.get(salon.id, 0), booked.get(salon.id, 0), tenant=tenant)


@router.patch("/{salon_id}", response_model=SalonOut)
async def update_salon(salon_id: uuid.UUID, body: SalonUpdateIn, user: CurrentUser, request: Request, db: DB) -> SalonOut:
    require_role(user, Role.platform_admin, Role.super_admin, Role.admin)
    salon = await ensure_salon_access(db, user, salon_id)
    data = body.model_dump(exclude_unset=True)
    if "status" in data and user.role != Role.platform_admin:
        raise Forbidden("Only the owner can open or close a salon")
    if "offers_home_service" in data and user.role not in {Role.platform_admin, Role.super_admin}:
        raise Forbidden("Only a Super Admin can change home services")
    allowed_bg = {"classic", "haircut", "floor", "colour", "makeup"}
    if "catalogue_bg" in data and data["catalogue_bg"] and data["catalogue_bg"] not in allowed_bg:
        raise AppError("Choose one of the catalogue backgrounds")
    if "closed_weekdays" in data and data["closed_weekdays"] is not None:
        if any(day < 0 or day > 6 for day in data["closed_weekdays"]):
            raise AppError("Closed days must be Monday to Sunday")
        data["closed_weekdays"] = sorted(set(data["closed_weekdays"]))
    if "closed_dates" in data and data["closed_dates"] is not None:
        data["closed_dates"] = sorted({str(day) for day in data["closed_dates"]})
    hours_changed = any(key in data for key in {"opens_at", "closes_at", "closed_weekdays", "closed_dates"})
    for k, v in data.items():
        if v is not None or k in {"opens_at", "closes_at", "catalogue_bg", "offers_home_service", "closed_weekdays", "closed_dates"}:
            setattr(salon, k, v)
    await db.flush()
    await db.refresh(salon)
    if hours_changed:
        from app.api.routes.bookings import flag_hours_conflicts

        await flag_hours_conflicts(db, salon)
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
    tenant = await db.get(Tenant, salon.tenant_id)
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
        PublicSalonOut(
            id=s.id,
            name=s.name,
            city=s.city,
            address=s.address,
            phone=s.phone,
            business_name=tname,
            offers_home_service=bool(s.offers_home_service),
        )
        for s, tname in rows
    ]


async def _catalogue_payload(db: DB, salons: list[Salon], tenant: Tenant | None, group_key: str) -> PublicCatalogueOut:
    from app.services.entitlements import tenant_allows

    home_on = await tenant_allows(db, tenant, "homeService") and any(bool(salon.offers_home_service) for salon in salons)
    packages_on = await tenant_allows(db, tenant, "packages")
    ids = [salon.id for salon in salons]
    categories = list(
        await db.scalars(
            select(ServiceCategory)
            .where(ServiceCategory.salon_id.in_(ids), ServiceCategory.is_active.is_(True))
            .order_by(ServiceCategory.sort_order, ServiceCategory.name)
        )
    )
    services = list(
        await db.scalars(
            select(Service)
            .where(Service.salon_id.in_(ids), Service.is_active.is_(True))
            .order_by(Service.category, Service.name)
        )
    )
    cats_by_salon: dict[uuid.UUID, list[ServiceCategory]] = {salon.id: [] for salon in salons}
    svcs_by_salon: dict[uuid.UUID, list[Service]] = {salon.id: [] for salon in salons}
    for cat in categories:
        cats_by_salon.setdefault(cat.salon_id, []).append(cat)
    for row in services:
        svcs_by_salon.setdefault(row.salon_id, []).append(row)

    packs_by_salon: dict[uuid.UUID, list[PublicCataloguePackage]] = {salon.id: [] for salon in salons}
    if packages_on and ids:
        packages = list(
            await db.scalars(
                select(Package)
                .where(
                    Package.salon_id.in_(ids),
                    Package.is_active.is_(True),
                    Package.show_in_catalogue.is_(True),
                    Package.validity_days >= 1,
                )
                .order_by(Package.is_featured.desc(), Package.name)
            )
        )
        package_ids = [row.id for row in packages]
        links = list(
            await db.scalars(select(PackageService).where(PackageService.package_id.in_(package_ids)))
        ) if package_ids else []
        service_ids_by_package: dict[uuid.UUID, list[uuid.UUID]] = {row.id: [] for row in packages}
        for link in links:
            service_ids_by_package.setdefault(link.package_id, []).append(link.service_id)
        names_by_id = {row.id: row.name for row in services}
        missing_ids = {
            service_id
            for row in packages
            for service_id in (
                service_ids_by_package.get(row.id)
                or ([row.service_id] if row.service_id else [])
            )
            if service_id not in names_by_id
        }
        if missing_ids:
            extra = list(await db.scalars(select(Service).where(Service.id.in_(missing_ids))))
            names_by_id.update({row.id: row.name for row in extra})
        for row in packages:
            covered = service_ids_by_package.get(row.id) or ([row.service_id] if row.service_id else [])
            packs_by_salon.setdefault(row.salon_id, []).append(
                PublicCataloguePackage(
                    id=row.id,
                    name=row.name,
                    sessions=row.sessions,
                    price=float(row.price),
                    validity_days=row.validity_days,
                    service_ids=covered,
                    service_names=[names_by_id[service_id] for service_id in covered if service_id in names_by_id],
                    is_featured=bool(row.is_featured),
                )
            )

    offers_by_salon: dict[uuid.UUID, list[PublicCatalogueOffer]] = {salon.id: [] for salon in salons}
    if ids:
        from datetime import UTC, datetime

        from app.services.offers import offer_headline, offer_is_live

        now = datetime.now(UTC)
        offer_rows = list(
            await db.scalars(
                select(Offer)
                .where(
                    Offer.salon_id.in_(ids),
                    Offer.is_active.is_(True),
                    Offer.show_in_catalogue.is_(True),
                )
                .order_by(Offer.kind, Offer.name)
            )
        )
        live_offers = [row for row in offer_rows if offer_is_live(row, now)]
        offer_ids = [row.id for row in live_offers]
        offer_links = list(
            await db.scalars(select(OfferService).where(OfferService.offer_id.in_(offer_ids)))
        ) if offer_ids else []
        services_by_offer: dict[uuid.UUID, list[uuid.UUID]] = {row.id: [] for row in live_offers}
        for link in offer_links:
            services_by_offer.setdefault(link.offer_id, []).append(link.service_id)
        for row in live_offers:
            covered = services_by_offer.get(row.id, [])
            offers_by_salon.setdefault(row.salon_id, []).append(
                PublicCatalogueOffer(
                    id=row.id,
                    name=row.name,
                    headline=offer_headline(row),
                    eligibility=row.eligibility or "",
                    kind=row.kind,
                    discount_type=row.discount_type,
                    discount_value=float(row.discount_value),
                    max_discount=float(row.max_discount) if row.max_discount is not None else None,
                    min_amount=float(row.min_amount or 0),
                    service_ids=covered,
                    service_names=[names_by_id[service_id] for service_id in covered if service_id in names_by_id],
                    ends_at=row.ends_at,
                )
            )

    catalogue_salons = []
    for salon in salons:
        catalogue_salons.append(
            PublicCatalogueSalon(
                id=salon.id,
                name=salon.name,
                city=salon.city,
                address=salon.address,
                phone=await salon_contact_phone(db, salon, tenant),
                logo_url=salon.logo_url,
                opens_at=salon.opens_at,
                closes_at=salon.closes_at,
                closed_weekdays=list(salon.closed_weekdays or []),
                closed_dates=list(salon.closed_dates or []),
                catalogue_bg=salon.catalogue_bg or "classic",
                offers_home_service=bool(salon.offers_home_service),
                categories=[
                    PublicCatalogueCategory(
                        id=cat.id, name=cat.name, icon=cat.icon, sort_order=cat.sort_order
                    )
                    for cat in cats_by_salon.get(salon.id, [])
                ],
                services=[
                    PublicCatalogueService(
                        id=row.id,
                        name=row.name,
                        category_id=row.category_id,
                        category=row.category,
                        duration_minutes=row.duration_minutes,
                        price=float(row.price),
                        compare_at_price=float(row.compare_at_price) if row.compare_at_price is not None else None,
                        description=row.description,
                        gst_rate=float(row.gst_rate),
                        gst_included=bool(row.gst_included),
                        for_whom=row.for_whom or "all",
                        allow_home_service=bool(row.allow_home_service),
                    )
                    for row in svcs_by_salon.get(salon.id, [])
                ],
                packages=packs_by_salon.get(salon.id, []),
                offers=offers_by_salon.get(salon.id, []),
            )
        )

    return PublicCatalogueOut(
        group_hex=group_key,
        business_name=(tenant.name if tenant else None) or salons[0].name,
        home_service=home_on,
        salons=catalogue_salons,
    )


@public_router.get("/catalogue/{group_hex}", response_model=PublicCatalogueOut)
async def public_catalogue(group_hex: str, db: DB) -> PublicCatalogueOut:
    """Customer catalogue. Opened from the salon subdomain or the older salted link."""
    parsed = parse_catalogue_token(group_hex)
    if parsed is None:
        salon = await db.scalar(
            select(Salon).where(func.lower(Salon.slug) == group_hex.strip().lower(), Salon.status == SalonStatus.active)
        )
        if salon is None:
            raise NotFound("Catalogue not found")
        tenant = await db.get(Tenant, salon.tenant_id)
        return await _catalogue_payload(db, [salon], tenant, salon.slug)

    code, salt = parsed
    owner = await db.scalar(
        select(User).where(func.upper(User.hex_code) == code, User.role == Role.super_admin)
    )
    if owner is None or owner.tenant_id is None or not catalogue_salt_ok(owner.catalogue_salt, salt):
        raise NotFound("Catalogue not found")

    salon_ids = list(
        await db.scalars(select(Membership.salon_id).where(Membership.user_id == owner.id))
    )
    if not salon_ids:
        raise NotFound("Catalogue not found")

    salons = list(
        await db.scalars(
            select(Salon)
            .where(Salon.id.in_(salon_ids), Salon.status == SalonStatus.active)
            .order_by(Salon.name)
        )
    )
    if not salons:
        raise NotFound("Catalogue not found")

    tenant = await db.get(Tenant, owner.tenant_id)
    return await _catalogue_payload(db, salons, tenant, owner.hex_code or code)
