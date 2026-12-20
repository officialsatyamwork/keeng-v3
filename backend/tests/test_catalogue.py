import uuid

import pytest

from app.db.session import get_sessionmaker
from app.models import Salon
from tests.conftest import API, auth, register_owner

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
    assert created.json()["gstRate"] == 18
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
    assert excluded.json()["gstRate"] == 18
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
