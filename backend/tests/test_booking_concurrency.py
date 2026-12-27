"""Stylist slots stay exclusive under concurrent booking requests."""

import asyncio
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

KOLKATA = ZoneInfo("Asia/Kolkata")
SLOT_TAKEN = "This time slot was just taken. Please choose another available time."


def _slot(hour=14, minute=0, days=2) -> str:
    when = (datetime.now(KOLKATA) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )
    return when.isoformat()


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    token = owner["accessToken"]
    salon = owner["user"]["salons"][0]
    headers = auth(token)
    return owner, salon, headers


async def _staff(client, owner_token: str, salon_id: str, email: str) -> dict:
    invited = await invite_and_accept(
        client, owner_token, email=email, role="staff", salon_ids=[salon_id]
    )
    await grant_skills(client, auth(owner_token), salon_id, invited["user"]["id"])
    return invited["user"]


async def _service(client, headers, salon_id: str, name: str, minutes: int) -> dict:
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": name, "durationMinutes": minutes, "price": 400},
    )
    assert created.status_code == 201, created.text
    await add_skill_to_salon_staff(client, headers, salon_id, created.json()["id"])
    return created.json()


async def _customer(client, headers, salon_id: str, name: str, phone: str) -> dict:
    created = await client.post(
        f"{API}/customers",
        headers=headers,
        json={"salonId": salon_id, "fullName": name, "phone": phone},
    )
    assert created.status_code == 201, created.text
    return created.json()


def _book_body(salon_id, customer_id, service_id, staff_id, starts, **extra):
    body = {
        "salonId": salon_id,
        "customerId": customer_id,
        "serviceId": service_id,
        "staffUserId": staff_id,
        "startsAt": starts,
    }
    body.update(extra)
    return body


async def test_two_simultaneous_bookings_same_stylist_only_one_succeeds(client):
    owner, salon, headers = await _desk(client, "race-owner@example.com", "Race Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "race-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    first = await _customer(client, headers, salon["id"], "Guest One", "9000011102")
    second = await _customer(client, headers, salon["id"], "Guest Two", "9000011103")
    starts = _slot()
    payload_a = _book_body(salon["id"], first["id"], service["id"], stylist["id"], starts)
    payload_b = _book_body(salon["id"], second["id"], service["id"], stylist["id"], starts)

    results = await asyncio.gather(
        client.post(f"{API}/appointments", headers=headers, json=payload_a),
        client.post(f"{API}/appointments", headers=headers, json=payload_b),
    )
    codes = sorted(row.status_code for row in results)
    assert codes == [201, 409], [row.text for row in results]
    loser = next(row for row in results if row.status_code == 409)
    assert loser.json()["error"]["code"] == "staff_busy"
    assert loser.json()["error"]["message"] == SLOT_TAKEN

    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": starts, "end": (datetime.fromisoformat(starts) + timedelta(hours=2)).isoformat()},
    )
    occupying = [row for row in listed.json() if row["status"] not in {"cancelled", "no_show"}]
    assert len(occupying) == 1


async def test_two_stylists_can_take_the_same_time(client):
    owner, salon, headers = await _desk(client, "two-stylist-owner@example.com", "Two Chair Salon")
    a = await _staff(client, owner["accessToken"], salon["id"], "stylist-a@example.com")
    b = await _staff(client, owner["accessToken"], salon["id"], "stylist-b@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000011203")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000011204")
    starts = _slot()
    first = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_a["id"], service["id"], a["id"], starts),
    )
    second = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_b["id"], service["id"], b["id"], starts),
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text


async def test_non_overlapping_and_overlapping_same_stylist(client):
    owner, salon, headers = await _desk(client, "overlap-owner@example.com", "Overlap Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "overlap-stylist@example.com")
    short = await _service(client, headers, salon["id"], "Short Cut", 30)
    long = await _service(client, headers, salon["id"], "Long Colour", 45)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000011302")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000011303")
    guest_c = await _customer(client, headers, salon["id"], "Guest C", "9000011304")
    start = _slot(14, 0)
    later = _slot(14, 30)
    first = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_a["id"], short["id"], stylist["id"], start),
    )
    assert first.status_code == 201, first.text
    adjacent = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_b["id"], short["id"], stylist["id"], later),
    )
    assert adjacent.status_code == 201, adjacent.text
    clash = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_c["id"], long["id"], stylist["id"], _slot(14, 15)),
    )
    assert clash.status_code == 409, clash.text
    assert clash.json()["error"]["message"] == SLOT_TAKEN


async def test_cancelled_appointment_releases_the_slot(client):
    owner, salon, headers = await _desk(client, "cancel-owner@example.com", "Cancel Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "cancel-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000011402")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000011403")
    starts = _slot()
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_a["id"], service["id"], stylist["id"], starts),
    )
    assert booked.status_code == 201, booked.text
    cancelled = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200, cancelled.text
    again = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_b["id"], service["id"], stylist["id"], starts),
    )
    assert again.status_code == 201, again.text


async def test_multiple_services_hold_the_full_duration(client):
    owner, salon, headers = await _desk(client, "multi-owner@example.com", "Multi Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "multi-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    colour = await _service(client, headers, salon["id"], "Colour", 45)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000011502")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000011503")
    guest_c = await _customer(client, headers, salon["id"], "Guest C", "9000011504")
    starts = _slot(14, 0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(
            salon["id"],
            guest_a["id"],
            cut["id"],
            stylist["id"],
            starts,
            serviceIds=[cut["id"], colour["id"]],
        ),
    )
    assert booked.status_code == 201, booked.text
    during = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_b["id"], cut["id"], stylist["id"], _slot(14, 30)),
    )
    assert during.status_code == 409, during.text
    after = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book_body(salon["id"], guest_c["id"], cut["id"], stylist["id"], _slot(15, 15)),
    )
    assert after.status_code == 201, after.text


async def test_other_salon_same_time_does_not_block(client):
    owner_a, salon_a, headers_a = await _desk(client, "tenant-a@example.com", "Tenant A")
    owner_b, salon_b, headers_b = await _desk(client, "tenant-b@example.com", "Tenant B")
    stylist_a = await _staff(client, owner_a["accessToken"], salon_a["id"], "tenant-a-stylist@example.com")
    stylist_b = await _staff(client, owner_b["accessToken"], salon_b["id"], "tenant-b-stylist@example.com")
    service_a = await _service(client, headers_a, salon_a["id"], "Cut", 30)
    service_b = await _service(client, headers_b, salon_b["id"], "Cut", 30)
    guest_a = await _customer(client, headers_a, salon_a["id"], "Guest A", "9000011603")
    guest_b = await _customer(client, headers_b, salon_b["id"], "Guest B", "9000011604")
    starts = _slot()
    first = await client.post(
        f"{API}/appointments",
        headers=headers_a,
        json=_book_body(salon_a["id"], guest_a["id"], service_a["id"], stylist_a["id"], starts),
    )
    second = await client.post(
        f"{API}/appointments",
        headers=headers_b,
        json=_book_body(salon_b["id"], guest_b["id"], service_b["id"], stylist_b["id"], starts),
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text


async def test_public_catalogue_concurrent_guests_only_one_succeeds(client):
    owner, salon, headers = await _desk(client, "public-race@example.com", "Public Race")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "public-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    slug = salon.get("slug")
    if not slug:
        detail = await client.get(f"{API}/salons/{salon['id']}", headers=headers)
        slug = detail.json()["slug"]
    starts = _slot()
    body_a = {
        "salonId": salon["id"],
        "serviceIds": [service["id"]],
        "staffUserId": stylist["id"],
        "startsAt": starts,
        "customerName": "Tab One",
        "customerPhone": "9000011702",
    }
    body_b = {**body_a, "customerName": "Tab Two", "customerPhone": "9000011703"}
    results = await asyncio.gather(
        client.post(f"{API}/public/catalogue/{slug}/appointments", json=body_a),
        client.post(f"{API}/public/catalogue/{slug}/appointments", json=body_b),
    )
    codes = sorted(row.status_code for row in results)
    assert codes == [201, 409], [row.text for row in results]
    loser = next(row for row in results if row.status_code == 409)
    assert loser.json()["error"]["message"] == SLOT_TAKEN
