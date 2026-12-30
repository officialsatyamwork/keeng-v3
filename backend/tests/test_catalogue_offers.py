"""Catalogue offers stay salon-scoped and discount bills without changing list prices."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import API, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    return owner, salon, auth(owner["accessToken"])


async def _service(client, headers, salon_id: str, name: str, price: float = 500) -> dict:
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": name, "durationMinutes": 30, "price": price, "gstIncluded": True},
    )
    assert created.status_code == 201, created.text
    return created.json()


async def test_catalogue_hides_inactive_expired_and_disabled_offers(client):
    _owner, salon, headers = await _desk(client, "offer-hide@glow.in", "Offer Hide Salon")
    cut = await _service(client, headers, salon["id"], "Cut", 800)
    hidden = await client.post(
        f"{API}/offers",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Hidden deal",
            "headline": "Get 25% OFF up to ₹200",
            "eligibility": "On haircuts",
            "kind": "special",
            "discountType": "percent",
            "discountValue": 25,
            "maxDiscount": 200,
            "serviceIds": [cut["id"]],
            "showInCatalogue": False,
        },
    )
    assert hidden.status_code == 201, hidden.text
    expired = await client.post(
        f"{API}/offers",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Old deal",
            "kind": "special",
            "discountType": "amount",
            "discountValue": 50,
            "endsAt": (datetime.now(UTC) - timedelta(days=1)).isoformat(),
            "showInCatalogue": True,
        },
    )
    assert expired.status_code == 201, expired.text
    live = await client.post(
        f"{API}/offers",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Live deal",
            "headline": "Get 25% OFF up to ₹200",
            "eligibility": "On haircuts",
            "kind": "special",
            "discountType": "percent",
            "discountValue": 25,
            "maxDiscount": 200,
            "serviceIds": [cut["id"]],
            "showInCatalogue": True,
        },
    )
    assert live.status_code == 201, live.text

    opened = await client.get(f"{API}/public/catalogue/{salon['slug']}")
    assert opened.status_code == 200, opened.text
    names = [row["name"] for row in opened.json()["salons"][0]["offers"]]
    assert names == ["Live deal"]
    listed = await client.get(f"{API}/services?salonId={salon['id']}", headers=headers)
    price = next(row["price"] for row in listed.json() if row["id"] == cut["id"])
    assert price == 800


async def test_booking_offer_is_validated_and_applied_without_changing_service_price(client):
    owner_a, salon_a, headers_a = await _desk(client, "offer-a@glow.in", "Offer Salon A")
    _owner_b, salon_b, headers_b = await _desk(client, "offer-b@glow.in", "Offer Salon B")
    cut = await _service(client, headers_a, salon_a["id"], "Cut A", 800)
    other = await _service(client, headers_b, salon_b["id"], "Cut B", 800)
    offer = await client.post(
        f"{API}/offers",
        headers=headers_a,
        json={
            "salonId": salon_a["id"],
            "name": "Hair deal",
            "kind": "special",
            "discountType": "percent",
            "discountValue": 25,
            "maxDiscount": 200,
            "minAmount": 500,
            "serviceIds": [cut["id"]],
            "showInCatalogue": True,
        },
    )
    assert offer.status_code == 201, offer.text
    stolen = await client.patch(
        f"{API}/offers/{offer.json()['id']}",
        headers=headers_b,
        json={"showInCatalogue": False},
    )
    assert stolen.status_code in {403, 404}, stolen.text

    hours = await client.patch(
        f"{API}/salons/{salon_a['id']}",
        headers=headers_a,
        json={"opensAt": "00:00:00", "closesAt": "23:45:00"},
    )
    assert hours.status_code == 200, hours.text
    invited = await invite_and_accept(client, owner_a["accessToken"], email="offer-staff@glow.in", role="staff", salon_ids=[salon_a["id"]])
    person = invited["user"]
    await grant_skills(client, headers_a, salon_a["id"], person["id"], [cut["id"]])

    day = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    slots = await client.get(
        f"{API}/public/catalogue/{salon_a['slug']}/slots",
        params={"salonId": salon_a["id"], "serviceId": cut["id"], "day": day, "staffUserId": person["id"]},
    )
    assert slots.status_code == 200, slots.text
    open_slot = next(
        (
            row for row in slots.json()
            if row.get("bookable") and datetime.fromisoformat(row["startsAt"]) > datetime.now(UTC)
        ),
        None,
    )
    if open_slot is None:
        pytest.skip("No open slot")

    blocked = await client.post(
        f"{API}/public/catalogue/{salon_a['slug']}/appointments",
        json={
            "salonId": salon_a["id"],
            "serviceIds": [other["id"]],
            "startsAt": open_slot["startsAt"],
            "staffUserId": person["id"],
            "customerName": "Offer Guest",
            "customerPhone": "9000011991",
            "offerId": offer.json()["id"],
        },
    )
    assert blocked.status_code in {404, 409}, blocked.text

    booked = await client.post(
        f"{API}/public/catalogue/{salon_a['slug']}/appointments",
        json={
            "salonId": salon_a["id"],
            "serviceIds": [cut["id"]],
            "startsAt": open_slot["startsAt"],
            "staffUserId": person["id"],
            "customerName": "Offer Guest",
            "customerPhone": "9000011992",
            "offerId": offer.json()["id"],
        },
    )
    assert booked.status_code == 201, booked.text

    listed = await client.get(f"{API}/services?salonId={salon_a['id']}", headers=headers_a)
    assert next(row["price"] for row in listed.json() if row["id"] == cut["id"]) == 800

    appointments = await client.get(f"{API}/appointments?salonId={salon_a['id']}", headers=headers_a)
    appt_id = next(row["id"] for row in appointments.json() if str(row.get("serviceId")) == str(cut["id"]))
    for status in ("confirmed", "checked_in", "in_service", "completed"):
        done = await client.patch(
            f"{API}/appointments/{appt_id}",
            headers=headers_a,
            json={"status": status},
        )
        assert done.status_code == 200, done.text
    desk = await invite_and_accept(client, owner_a["accessToken"], email="offer-desk@glow.in", role="employee", salon_ids=[salon_a["id"]])
    invoices = await client.get(f"{API}/invoices?salonId={salon_a['id']}", headers=auth(desk["token"]))
    assert invoices.status_code == 200, invoices.text
    bill = next(row for row in invoices.json() if str(row.get("appointmentId")) == str(appt_id))
    assert bill["discount"] == 200
    assert bill["total"] < 800
