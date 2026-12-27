"""The same email can belong to two salons, but not twice inside one salon."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import API, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _desk_with_service(client, *, owner_email: str, desk_email: str, business: str, phone: str):
    owner = await register_owner(client, email=owner_email, business=business, phone=phone)
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email=desk_email, role="employee", salon_ids=[salon_id]
    )
    service = await client.post(
        f"{API}/services",
        headers=auth(desk["token"]),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 500},
    )
    assert service.status_code == 201, service.text
    await grant_skills(client, auth(desk["token"]), salon_id, desk["user"]["id"], [service.json()["id"]])
    return salon_id, desk, service.json()["id"]


async def test_two_salons_can_keep_the_same_customer_email(client):
    salon_a, desk_a, service_a = await _desk_with_service(
        client,
        owner_email="iso-a-owner@example.com",
        desk_email="iso-a-desk@example.com",
        business="Salon A",
        phone="9000008700",
    )
    salon_b, desk_b, service_b = await _desk_with_service(
        client,
        owner_email="iso-b-owner@example.com",
        desk_email="iso-b-desk@example.com",
        business="Salon B",
        phone="9000008701",
    )
    payload = {"fullName": "Satyam Gupta", "email": "satyam@example.com", "phone": "9876501234"}

    created_a = await client.post(
        f"{API}/customers",
        headers=auth(desk_a["token"]),
        json={"salonId": salon_a, **payload},
    )
    assert created_a.status_code == 201, created_a.text
    created_b = await client.post(
        f"{API}/customers",
        headers=auth(desk_b["token"]),
        json={"salonId": salon_b, **payload},
    )
    assert created_b.status_code == 201, created_b.text
    assert created_a.json()["id"] != created_b.json()["id"]

    duplicate_a = await client.post(
        f"{API}/customers",
        headers=auth(desk_a["token"]),
        json={"salonId": salon_a, "fullName": "Satyam Again", "email": "Satyam@example.com", "phone": "9876509999"},
    )
    assert duplicate_a.status_code == 409, duplicate_a.text
    assert duplicate_a.json()["error"]["code"] == "customer_exists"

    listed_a = await client.get(f"{API}/customers?salonId={salon_a}", headers=auth(desk_a["token"]))
    listed_b = await client.get(f"{API}/customers?salonId={salon_b}", headers=auth(desk_b["token"]))
    assert [row["id"] for row in listed_a.json() if row["email"] == "satyam@example.com"] == [created_a.json()["id"]]
    assert [row["id"] for row in listed_b.json() if row["email"] == "satyam@example.com"] == [created_b.json()["id"]]
    assert created_b.json()["id"] not in [row["id"] for row in listed_a.json()]
    assert created_a.json()["id"] not in [row["id"] for row in listed_b.json()]

    start_a = (datetime.now(UTC) + timedelta(days=2)).replace(hour=11, minute=0, second=0, microsecond=0)
    start_b = start_a + timedelta(hours=2)
    booked_a = await client.post(
        f"{API}/appointments",
        headers=auth(desk_a["token"]),
        json={
            "salonId": salon_a,
            "serviceId": service_a,
            "startsAt": start_a.isoformat().replace("+00:00", "Z"),
            "staffUserId": desk_a["user"]["id"],
            "customerId": created_a.json()["id"],
        },
    )
    booked_b = await client.post(
        f"{API}/appointments",
        headers=auth(desk_b["token"]),
        json={
            "salonId": salon_b,
            "serviceId": service_b,
            "startsAt": start_b.isoformat().replace("+00:00", "Z"),
            "staffUserId": desk_b["user"]["id"],
            "customerName": "Satyam Gupta",
            "customerPhone": "9876501234",
            "customerEmail": "satyam@example.com",
        },
    )
    assert booked_a.status_code == 201, booked_a.text
    assert booked_b.status_code == 201, booked_b.text
    assert booked_a.json()["customerId"] == created_a.json()["id"]
    assert booked_b.json()["customerId"] == created_b.json()["id"]

    visits_a = await client.get(f"{API}/customers/{created_a.json()['id']}/visits", headers=auth(desk_a["token"]))
    visits_b = await client.get(f"{API}/customers/{created_b.json()['id']}/visits", headers=auth(desk_b["token"]))
    assert visits_a.status_code == 200, visits_a.text
    assert visits_b.status_code == 200, visits_b.text
    assert [row["id"] for row in visits_a.json()] == [booked_a.json()["id"]]
    assert [row["id"] for row in visits_b.json()] == [booked_b.json()["id"]]

    stolen = await client.get(f"{API}/customers/{created_a.json()['id']}/visits", headers=auth(desk_b["token"]))
    assert stolen.status_code == 404, stolen.text
    foreign_list = await client.get(f"{API}/customers?salonId={salon_a}", headers=auth(desk_b["token"]))
    assert foreign_list.status_code == 404, foreign_list.text


async def test_concurrent_creates_keep_one_profile_in_the_same_salon(client):
    salon_id, desk, _service = await _desk_with_service(
        client,
        owner_email="iso-race-owner@example.com",
        desk_email="iso-race-desk@example.com",
        business="Race Salon",
        phone="9000008702",
    )
    body = {
        "salonId": salon_id,
        "fullName": "Satyam Gupta",
        "email": "satyam.race@example.com",
        "phone": "9876501235",
    }

    async def create():
        return await client.post(f"{API}/customers", headers=auth(desk["token"]), json=body)

    first, second = await asyncio.gather(create(), create())
    statuses = sorted([first.status_code, second.status_code])
    assert statuses in ([201, 201], [201, 409]), (first.text, second.text)
    listed = await client.get(f"{API}/customers?salonId={salon_id}", headers=auth(desk["token"]))
    matches = [row for row in listed.json() if row["email"] == "satyam.race@example.com"]
    assert len(matches) == 1
