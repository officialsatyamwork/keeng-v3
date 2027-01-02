import uuid
from datetime import UTC, datetime

import pytest

from app.db.session import get_sessionmaker
from app.models import Salon, Tenant, User
from app.services.entitlements import ensure_subscription
from tests.conftest import API, auth, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_removing_demo_catalogue_keeps_services_the_salon_added(client):
    owner = await register_owner(client, email="catalogue-owner@example.com", business="Catalogue Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    headers = auth(token)

    own = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Beard Spa",
            "category": "House Specials",
            "durationMinutes": 30,
            "price": 350,
        },
    )
    assert own.status_code == 201, own.text

    installed = await client.post(f"{API}/services/install-sample?salonId={salon_id}", headers=headers, json={})
    assert installed.status_code == 200, installed.text
    assert installed.json()["categoriesCreated"] > 0
    assert installed.json()["servicesCreated"] > 0

    removed = await client.delete(f"{API}/services/sample?salonId={salon_id}", headers=headers)
    assert removed.status_code == 204, removed.text

    services = await client.get(f"{API}/services?salonId={salon_id}", headers=headers)
    assert services.status_code == 200, services.text
    names = [row["name"] for row in services.json()]
    assert names == ["Beard Spa"]

    categories = await client.get(f"{API}/service-categories?salonId={salon_id}", headers=headers)
    assert categories.status_code == 200, categories.text
    assert [row["name"] for row in categories.json()] == ["House Specials"]


async def test_catalogue_suggestions_are_templates_and_duplicate_services_are_rejected(client):
    owner = await register_owner(client, email="suggest-owner@example.com", business="Suggest Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    headers = auth(token)

    suggestions = await client.get(f"{API}/catalogue-suggestions", headers=headers)
    assert suggestions.status_code == 200, suggestions.text
    packs = suggestions.json()
    labels = [row["label"] for row in packs]
    assert labels[:3] == ["Haircuts", "Hair Wash", "Hair Spa"]
    haircuts = next(row for row in packs if row["label"] == "Haircuts")
    assert [row["name"] for row in haircuts["services"]][:5] == [
        "Men's Haircut",
        "Women's Haircut",
        "Boy's Haircut",
        "Girl's Haircut",
        "Women's Fringe Cut",
    ]
    assert haircuts["services"][0]["forWhom"] == "men"
    assert haircuts["services"][1]["forWhom"] == "women"

    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Bob Cut",
            "category": "Haircuts",
            "durationMinutes": 45,
            "price": 450,
            "gstRate": 18,
            "description": "Classic bob",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["description"] == "Classic bob"
    assert created.json()["price"] == 450
    assert created.json()["durationMinutes"] == 45
    assert created.json()["gstRate"] == 5
    assert created.json()["gstIncluded"] is True
    assert created.json()["forWhom"] == "all"

    excluded = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Hair Spa",
            "category": "Hair Spa",
            "durationMinutes": 45,
            "price": 900,
            "gstRate": 18,
            "gstIncluded": False,
        },
    )
    assert excluded.status_code == 201, excluded.text
    assert excluded.json()["gstRate"] == 5
    assert excluded.json()["gstIncluded"] is False

    women = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Women's Haircut",
            "category": "Haircuts",
            "durationMinutes": 45,
            "price": 1200,
            "forWhom": "women",
            "description": "A professional haircut tailored to your style by an expert stylist.",
        },
    )
    assert women.status_code == 201, women.text
    assert women.json()["forWhom"] == "women"
    assert women.json()["description"] == "A professional haircut tailored to your style by an expert stylist."

    men = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Men's Haircut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 800,
        },
    )
    assert men.status_code == 201, men.text
    assert men.json()["forWhom"] == "men"

    duplicate = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "bob cut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 200,
        },
    )
    assert duplicate.status_code == 409, duplicate.text


async def test_service_keeps_original_price_for_catalogue_strikethrough(client):
    owner = await register_owner(client, email="compare-price-owner@example.com", business="Compare Price Salon")
    token = owner["accessToken"]
    salon = owner["user"]["salons"][0]
    headers = auth(token)

    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Hair Deal Cut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 374,
            "compareAtPrice": 429,
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["price"] == 374
    assert created.json()["compareAtPrice"] == 429

    blocked = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Bad Deal Cut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 374,
            "compareAtPrice": 300,
        },
    )
    assert blocked.status_code == 400, blocked.text

    opened = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    assert opened.status_code == 200, opened.text
    services = opened.json()["salons"][0]["services"]
    deal = next(row for row in services if row["name"] == "Hair Deal Cut")
    assert deal["price"] == 374
    assert deal["compareAtPrice"] == 429


async def test_catalogue_opens_on_the_salon_subdomain_slug(client):
    owner = await register_owner(client, email="slug-owner@example.com", business="Kingsman Studio")
    slug = owner["user"]["salons"][0]["slug"]
    assert slug == "kingsman-studio"

    opened = await client.get(f"{API}/public/catalogue/{slug}")
    assert opened.status_code == 200, opened.text
    body = opened.json()
    assert body["groupHex"] == slug
    assert body["salons"][0]["name"] == "Kingsman Studio"
    assert "logoUrl" in body["salons"][0]
    assert "opensAt" in body["salons"][0]
    assert "closesAt" in body["salons"][0]
    assert body["salons"][0]["catalogueBg"] == "classic"


async def test_new_branch_slug_includes_the_address(client):
    owner = await register_owner(client, email="branch-slug-owner@example.com", business="Branch Studio")
    first = await client.post(
        f"{API}/salons",
        headers=auth(owner["accessToken"]),
        json={"name": "Branch Studio", "city": "Pune", "address": "FC Road", "phone": "9123456701"},
    )
    second = await client.post(
        f"{API}/salons",
        headers=auth(owner["accessToken"]),
        json={"name": "Branch Studio", "city": "Pune", "address": "Baner", "phone": "9123456702"},
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    first_slug = first.json().get("slug")
    second_slug = second.json().get("slug")
    if not first_slug:
        first_slug = (await client.get(f"{API}/salons/{first.json()['id']}", headers=auth(owner["accessToken"]))).json().get("slug")
    if not second_slug:
        me = await client.get(f"{API}/auth/me", headers=auth(owner["accessToken"]))
        found = {row["id"]: row.get("slug") for row in me.json()["salons"]}
        first_slug = first_slug or found.get(first.json()["id"])
        second_slug = found.get(second.json()["id"])
    assert first_slug == "branch-studio-fc-road-pune"
    assert second_slug == "branch-studio-baner-pune"
    opened = await client.get(f"{API}/public/catalogue/{first_slug}")
    assert opened.status_code == 200, opened.text
    assert opened.json()["salons"][0]["address"] == "FC Road"


async def test_catalogue_uses_the_super_admin_phone_when_salon_still_has_the_platform_number(client):
    owner = await register_owner(
        client,
        email="phone-owner@example.com",
        business="Phone Salon",
        phone="9811122233",
    )
    salon = owner["user"]["salons"][0]
    async with get_sessionmaker()() as db:
        row = await db.get(Salon, uuid.UUID(salon["id"]))
        row.phone = "9876500000"
        await db.commit()

    opened = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    assert opened.status_code == 200, opened.text
    assert opened.json()["salons"][0]["phone"] == "9811122233"


async def test_catalogue_report_counts_qr_scans_and_the_people_who_opened_it(client):
    owner = await register_owner(client, email="traffic-owner@example.com", business="Traffic Salon")
    token = owner["accessToken"]
    salon = owner["user"]["salons"][0]
    salon_id = salon["id"]
    slug = salon["slug"]
    headers = auth(token)

    for visitor in ("person-a", "person-a", "person-b"):
        recorded = await client.post(
            f"{API}/public/catalogue/{slug}/events",
            json={"salonId": salon_id, "kind": "scan", "visitor": visitor},
        )
        assert recorded.status_code == 204, recorded.text

    viewed = await client.post(
        f"{API}/public/catalogue/{slug}/events",
        json={"salonId": salon_id, "kind": "service_view", "serviceName": "Beard Spa", "visitor": "person-a"},
    )
    assert viewed.status_code == 204, viewed.text

    report = await client.get(f"{API}/catalogue-report?salonId={salon_id}&days=7", headers=headers)
    assert report.status_code == 200, report.text
    body = report.json()
    assert body["scans"] == 3
    assert body["people"] == 2
    assert body["serviceViews"] == 1
    assert body["topServices"] == [{"name": "Beard Spa", "views": 1}]
    assert body["recent"][0]["kind"] == "service_view"


async def _close_setup(salon_id: str, owner_id: str) -> None:
    async with get_sessionmaker()() as db:
        salon = await db.get(Salon, uuid.UUID(salon_id))
        tenant = await db.get(Tenant, salon.tenant_id)
        sub = await ensure_subscription(db, tenant)
        owner = await db.get(User, uuid.UUID(owner_id))
        sub.trial_activated = True
        owner.terms_accepted_at = datetime.now(UTC)
        await db.commit()


async def test_new_category_service_is_not_assigned_automatically(client):
    owner = await register_owner(client, email="skill-grant-owner@example.com", business="Skill Grant Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    headers = auth(token)
    await _close_setup(salon_id, owner["user"]["id"])

    men_cut = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Men's Haircut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 400,
            "forWhom": "men",
        },
    )
    nails = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Basic Manicure",
            "category": "Nails",
            "durationMinutes": 30,
            "price": 200,
        },
    )
    assert men_cut.status_code == 201, men_cut.text
    assert nails.status_code == 201, nails.text

    haircuts = await invite_and_accept(
        client, token, email="haircuts-stylist@example.com", role="staff", salon_ids=[salon_id]
    )
    women = await invite_and_accept(
        client, token, email="women-stylist@example.com", role="staff", salon_ids=[salon_id]
    )
    men = await invite_and_accept(
        client, token, email="men-stylist@example.com", role="staff", salon_ids=[salon_id]
    )
    nail_tech = await invite_and_accept(
        client, token, email="nails-stylist@example.com", role="staff", salon_ids=[salon_id]
    )
    all_rounder = await invite_and_accept(
        client, token, email="all-stylist@example.com", role="staff", salon_ids=[salon_id]
    )

    async def save(user_id: str, service_ids: list[str], audience: str) -> None:
        saved = await client.put(
            f"{API}/staff/{user_id}/skills",
            headers=headers,
            json={"salonId": salon_id, "serviceIds": service_ids, "clientAudience": audience},
        )
        assert saved.status_code == 200, saved.text

    await save(nail_tech["user"]["id"], [nails.json()["id"]], "custom")
    await save(all_rounder["user"]["id"], [men_cut.json()["id"], nails.json()["id"]], "all")
    await save(haircuts["user"]["id"], [men_cut.json()["id"]], "custom")
    await save(women["user"]["id"], [men_cut.json()["id"]], "women")
    await save(men["user"]["id"], [men_cut.json()["id"]], "men")

    women_cut = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Women's Haircut",
            "category": "Haircuts",
            "durationMinutes": 45,
            "price": 500,
            "forWhom": "women",
        },
    )
    assert women_cut.status_code == 201, women_cut.text
    women_cut_id = women_cut.json()["id"]

    listed = await client.get(f"{API}/staff", headers=headers, params={"salonId": salon_id})
    assert listed.status_code == 200, listed.text
    by_id = {row["userId"]: {str(item) for item in row["serviceIds"]} for row in listed.json()}
    assert women_cut_id not in by_id[haircuts["user"]["id"]]
    assert women_cut_id not in by_id[women["user"]["id"]]
    assert women_cut_id not in by_id[men["user"]["id"]]
    assert women_cut_id not in by_id[nail_tech["user"]["id"]]
    assert women_cut_id not in by_id[all_rounder["user"]["id"]]

    spa = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Beard Spa",
            "category": "House Specials",
            "durationMinutes": 30,
            "price": 350,
        },
    )
    assert spa.status_code == 201, spa.text
    listed = await client.get(f"{API}/staff", headers=headers, params={"salonId": salon_id})
    by_id = {row["userId"]: {str(item) for item in row["serviceIds"]} for row in listed.json()}
    assert spa.json()["id"] not in by_id[all_rounder["user"]["id"]]
    assert spa.json()["id"] not in by_id[haircuts["user"]["id"]]


async def test_every_service_keeps_at_least_one_staff(client):
    owner = await register_owner(client, email="cover-owner@example.com", business="Cover Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    headers = auth(token)
    await _close_setup(salon_id, owner["user"]["id"])

    cut = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": "Men's Haircut", "category": "Haircuts", "durationMinutes": 30, "price": 400, "forWhom": "men"},
    )
    girls = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": "Girl's Haircut", "category": "Haircuts", "durationMinutes": 30, "price": 350, "forWhom": "women"},
    )
    nails = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": "Basic Manicure", "category": "Nails", "durationMinutes": 30, "price": 200},
    )
    assert cut.status_code == 201, cut.text
    assert girls.status_code == 201, girls.text
    assert nails.status_code == 201, nails.text

    cutter = await invite_and_accept(client, token, email="cover-cutter@example.com", role="staff", salon_ids=[salon_id])
    girl_stylist = await invite_and_accept(client, token, email="cover-girls@example.com", role="staff", salon_ids=[salon_id])
    nail_tech = await invite_and_accept(client, token, email="cover-nails@example.com", role="staff", salon_ids=[salon_id])
    saved_nails = await client.put(
        f"{API}/staff/{nail_tech['user']['id']}/skills",
        headers=headers,
        json={"salonId": salon_id, "serviceIds": [nails.json()["id"]], "clientAudience": "custom"},
    )
    assert saved_nails.status_code == 200, saved_nails.text
    saved_girls = await client.put(
        f"{API}/staff/{girl_stylist['user']['id']}/skills",
        headers=headers,
        json={"salonId": salon_id, "serviceIds": [girls.json()["id"]], "clientAudience": "women"},
    )
    assert saved_girls.status_code == 200, saved_girls.text
    saved_cut = await client.put(
        f"{API}/staff/{cutter['user']['id']}/skills",
        headers=headers,
        json={"salonId": salon_id, "serviceIds": [cut.json()["id"]], "clientAudience": "custom"},
    )
    assert saved_cut.status_code == 200, saved_cut.text

    fringe = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Women's Fringe Cut",
            "category": "Haircuts",
            "durationMinutes": 15,
            "price": 300,
            "forWhom": "women",
        },
    )
    assert fringe.status_code == 201, fringe.text
    fringe_id = fringe.json()["id"]
    listed = await client.get(f"{API}/staff", headers=headers, params={"salonId": salon_id})
    assert listed.status_code == 200, listed.text
    holders = [row["userId"] for row in listed.json() if fringe_id in {str(item) for item in row["serviceIds"]}]
    assert holders == []

    assigned = await client.put(
        f"{API}/staff/{girl_stylist['user']['id']}/skills",
        headers=headers,
        json={"salonId": salon_id, "serviceIds": [girls.json()["id"], fringe_id], "clientAudience": "women"},
    )
    assert assigned.status_code == 200, assigned.text

    blocked = await client.put(
        f"{API}/staff/{girl_stylist['user']['id']}/skills",
        headers=headers,
        json={"salonId": salon_id, "serviceIds": [girls.json()["id"]], "clientAudience": "women"},
    )
    assert blocked.status_code == 409, blocked.text
    assert (blocked.json().get("error") or {}).get("code") == "service_needs_staff"
