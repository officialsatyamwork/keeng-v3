"""Per-salon home service: default on, owner can turn it off, booking rejects home visits."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import API, auth, grant_skills, last_token_from_email, register_owner
from tests.test_plans import _master

pytestmark = pytest.mark.asyncio(loop_scope="session")

PASSWORD = "Str0ng-pass!"


async def test_existing_salon_keeps_home_service_on(client):
    owner = await register_owner(client, email="home-default@example.com", business="Home Default")
    salon = owner["user"]["salons"][0]
    assert salon["offersHomeService"] is True
    detail = await client.get(f"{API}/salons/{salon['id']}", headers=auth(owner["accessToken"]))
    assert detail.status_code == 200, detail.text
    assert detail.json()["offersHomeService"] is True


async def test_invite_can_turn_home_service_off_and_booking_rejects_home(client):
    master = await _master(client)
    salon = await client.post(
        f"{API}/salons",
        headers=auth(master["accessToken"]),
        json={"name": "No Home Studio", "city": "Pune", "address": "FC Road", "phone": "9123456711"},
    )
    assert salon.status_code == 201, salon.text
    created = await client.post(
        f"{API}/users",
        headers=auth(master["accessToken"]),
        json={
            "fullName": "Home Owner",
            "email": "home-owner@example.com",
            "phone": "9123456712",
            "role": "super_admin",
            "salonIds": [salon.json()["id"]],
            "branchLimit": 1,
        },
    )
    assert created.status_code == 201, created.text
    token = last_token_from_email()
    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={
            "token": token,
            "password": PASSWORD,
            "salonName": "No Home Studio",
            "offersHomeService": False,
        },
    )
    assert accepted.status_code == 200, accepted.text
    headers = auth(accepted.json()["accessToken"])
    me = (await client.get(f"{API}/auth/me", headers=headers)).json()
    assert me["salons"][0]["offersHomeService"] is False

    slug = me["salons"][0]["slug"]
    catalogue = await client.get(f"{API}/public/catalogue/{slug}")
    assert catalogue.status_code == 200, catalogue.text
    assert catalogue.json()["salons"][0]["offersHomeService"] is False
    assert catalogue.json()["homeService"] is False

    staff = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Home Staff",
            "phone": "9123456713",
            "role": "staff",
            "salonIds": [salon.json()["id"]],
            "onboarding": True,
            "sendInvite": False,
        },
    )
    assert staff.status_code == 201, staff.text
    customer = await client.post(
        f"{API}/customers",
        headers=headers,
        json={"salonId": salon.json()["id"], "fullName": "Home Guest", "phone": "9123456714"},
    )
    assert customer.status_code == 201, customer.text
    service = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon.json()["id"], "name": "Haircut", "durationMinutes": 30, "price": 400},
    )
    assert service.status_code == 201, service.text
    await grant_skills(client, headers, salon.json()["id"], staff.json()["id"], [service.json()["id"]])
    starts = (datetime.now(UTC) + timedelta(days=1)).replace(hour=6, minute=30, second=0, microsecond=0)
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon.json()["id"],
            "customerId": customer.json()["id"],
            "serviceId": service.json()["id"],
            "staffUserId": staff.json()["id"],
            "startsAt": starts.isoformat().replace("+00:00", "Z"),
            "place": "home",
            "address": "12 Lane",
            "homeCharge": 100,
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "home_off"

    public_blocked = await client.post(
        f"{API}/public/catalogue/{slug}/appointments",
        json={
            "salonId": salon.json()["id"],
            "serviceIds": [service.json()["id"]],
            "staffUserId": staff.json()["id"],
            "startsAt": starts.isoformat().replace("+00:00", "Z"),
            "customerName": "Home Guest",
            "customerPhone": "9123456714",
            "place": "home",
            "address": "12 Lane",
        },
    )
    assert public_blocked.status_code == 409, public_blocked.text
    assert public_blocked.json()["error"]["code"] == "home_off"

    turned_on = await client.patch(
        f"{API}/salons/{salon.json()['id']}",
        headers=headers,
        json={"offersHomeService": True},
    )
    assert turned_on.status_code == 200, turned_on.text
    assert turned_on.json()["offersHomeService"] is True
    again = (await client.get(f"{API}/auth/me", headers=headers)).json()
    assert again["salons"][0]["offersHomeService"] is True
