"""Package catalogue visibility stays salon-scoped and does not change sales."""

import pytest

from tests.conftest import API, auth, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    return owner, salon, auth(owner["accessToken"])


async def _service(client, headers, salon_id: str, name: str) -> dict:
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": name, "durationMinutes": 30, "price": 500, "gstIncluded": True},
    )
    assert created.status_code == 201, created.text
    return created.json()


async def _package(client, headers, salon_id: str, service_id: str, name: str, **extra) -> dict:
    created = await client.post(
        f"{API}/packages",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": name,
            "sessions": 4,
            "price": 1600,
            "validityDays": 90,
            "serviceIds": [service_id],
            **extra,
        },
    )
    assert created.status_code == 201, created.text
    return created.json()


async def test_new_package_stays_hidden_until_catalogue_visibility_is_on(client):
    owner, salon, headers = await _desk(client, "pack-hide@glow.in", "Hide Pack Salon")
    cut = await _service(client, headers, salon["id"], "Cut")
    created = await _package(client, headers, salon["id"], cut["id"], "Hidden pack")
    assert created["showInCatalogue"] is False
    assert created["isFeatured"] is False
    assert created["isActive"] is True

    opened = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    assert opened.status_code == 200, opened.text
    assert opened.json()["salons"][0]["packages"] == []

    shown = await client.patch(
        f"{API}/packages/{created['id']}",
        headers=headers,
        json={"showInCatalogue": True, "isFeatured": True},
    )
    assert shown.status_code == 200, shown.text
    assert shown.json()["showInCatalogue"] is True
    assert shown.json()["isFeatured"] is True
    assert shown.json()["isActive"] is True
    assert shown.json()["price"] == 1600
    assert shown.json()["sessions"] == 4

    listed = await client.get(f"{API}/packages?salonId={salon['id']}", headers=headers)
    row = next(item for item in listed.json() if item["id"] == created["id"])
    assert row["showInCatalogue"] is True
    assert row["isFeatured"] is True

    visible = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    packs = visible.json()["salons"][0]["packages"]
    assert [item["name"] for item in packs] == ["Hidden pack"]
    assert packs[0]["isFeatured"] is True
    assert packs[0]["price"] == 1600

    hidden = await client.patch(
        f"{API}/packages/{created['id']}",
        headers=headers,
        json={"showInCatalogue": False},
    )
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["isActive"] is True
    gone = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    assert gone.json()["salons"][0]["packages"] == []


async def test_hiding_a_package_keeps_sold_visits_and_salon_isolation(client):
    owner_a, salon_a, headers_a = await _desk(client, "pack-a@glow.in", "Pack Salon A")
    owner_b, salon_b, headers_b = await _desk(client, "pack-b@glow.in", "Pack Salon B")
    cut_a = await _service(client, headers_a, salon_a["id"], "Cut A")
    cut_b = await _service(client, headers_b, salon_b["id"], "Cut B")
    pack_a = await _package(client, headers_a, salon_a["id"], cut_a["id"], "Alpha pack", showInCatalogue=True, isFeatured=True)
    pack_b = await _package(client, headers_b, salon_b["id"], cut_b["id"], "Beta pack", showInCatalogue=True)

    guest = await client.post(
        f"{API}/customers",
        headers=headers_a,
        json={"salonId": salon_a["id"], "fullName": "Pack Guest", "phone": "9000011888"},
    )
    assert guest.status_code == 201, guest.text
    sold = await client.post(
        f"{API}/customer-packages",
        headers=headers_a,
        json={"customerId": guest.json()["id"], "packageId": pack_a["id"]},
    )
    assert sold.status_code == 201, sold.text

    stolen = await client.patch(
        f"{API}/packages/{pack_a['id']}",
        headers=headers_b,
        json={"showInCatalogue": False},
    )
    assert stolen.status_code in {403, 404}, stolen.text

    hidden = await client.patch(
        f"{API}/packages/{pack_a['id']}",
        headers=headers_a,
        json={"showInCatalogue": False},
    )
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["isActive"] is True

    catalogue_a = await client.get(f"{API}/public/catalogue/{salon_a['slug']}")
    catalogue_b = await client.get(f"{API}/public/catalogue/{salon_b['slug']}")
    assert catalogue_a.json()["salons"][0]["packages"] == []
    assert [item["name"] for item in catalogue_b.json()["salons"][0]["packages"]] == ["Beta pack"]

    held = await client.get(f"{API}/customer-packages?salonId={salon_a['id']}", headers=headers_a)
    row = next(item for item in held.json() if item["id"] == sold.json()["id"])
    assert row["sessionsTotal"] == 4
    assert row["sessionsUsed"] == 0
    assert row["status"] == "active"

    sell_again = await client.post(
        f"{API}/customer-packages",
        headers=headers_a,
        json={"customerId": guest.json()["id"], "packageId": pack_a["id"]},
    )
    assert sell_again.status_code == 201, sell_again.text
