"""Salon onboarding: pending trial, staff/customer/demo booking, one-time trial start."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import API, auth, grant_skills, last_token_from_email
from tests.test_plans import _master

pytestmark = pytest.mark.asyncio(loop_scope="session")

PASSWORD = "Str0ng-pass!"


async def _invite_salon_owner(client, master_token: str) -> dict:
    salon = await client.post(
        f"{API}/salons",
        headers=auth(master_token),
        json={"name": "Lotus Studio", "city": "Pune", "address": "FC Road", "phone": "9123456701"},
    )
    assert salon.status_code == 201, salon.text
    created = await client.post(
        f"{API}/users",
        headers=auth(master_token),
        json={
            "fullName": "Asha Owner",
            "email": "asha-owner@lotus.glow.in",
            "phone": "9123456702",
            "role": "super_admin",
            "salonIds": [salon.json()["id"]],
            "branchLimit": 1,
        },
    )
    assert created.status_code == 201, created.text
    token = last_token_from_email()
    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={"token": token, "password": PASSWORD, "salonName": "Lotus Studio"},
    )
    assert accepted.status_code == 200, accepted.text
    client.cookies.clear()
    return {
        "salonId": salon.json()["id"],
        "token": accepted.json()["accessToken"],
        "user": accepted.json()["user"],
        "tenantId": accepted.json()["user"]["tenant"]["id"],
    }


async def test_new_platform_salon_waits_for_trial_and_onboarding_writes(client):
    master = await _master(client)
    owner = await _invite_salon_owner(client, master["accessToken"])
    headers = auth(owner["token"])

    me = (await client.get(f"{API}/auth/me", headers=headers)).json()
    assert me["subscription"]["trialActivated"] is False
    assert me["subscription"]["status"] == "pending_trial"
    assert me["featureAccess"]["operations"]["allowed"] is True

    counted = await client.patch(
        f"{API}/onboarding",
        headers=headers,
        json={"step": 4, "draft": {"staffCount": 1}},
    )
    assert counted.status_code == 200, counted.text
    assert counted.json()["staffCount"] == 1

    staff = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Neha Staff",
            "phone": "9123456703",
            "role": "staff",
            "salonIds": [owner["salonId"]],
            "onboarding": True,
            "sendInvite": False,
        },
    )
    assert staff.status_code == 201, staff.text
    again = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Neha Staff",
            "phone": "9123456703",
            "role": "staff",
            "salonIds": [owner["salonId"]],
            "onboarding": True,
        },
    )
    assert again.status_code == 201, again.text
    assert again.json()["id"] == staff.json()["id"]

    customer = await client.post(
        f"{API}/customers",
        headers=headers,
        json={"salonId": owner["salonId"], "fullName": "Riya Shah", "phone": "9123456704"},
    )
    assert customer.status_code == 201, customer.text

    demo = await client.post(
        f"{API}/onboarding/demo-customer",
        headers=headers,
        json={"salonId": owner["salonId"]},
    )
    assert demo.status_code == 200, demo.text
    demo_again = await client.post(
        f"{API}/onboarding/demo-customer",
        headers=headers,
        json={"salonId": owner["salonId"]},
    )
    assert demo_again.json()["id"] == demo.json()["id"]

    service = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "name": "Haircut",
            "category": "Hair",
            "durationMinutes": 30,
            "price": 499,
        },
    )
    assert service.status_code == 201, service.text
    listed = await client.get(f"{API}/staff", headers=headers, params={"salonId": owner["salonId"]})
    assert listed.status_code == 200, listed.text
    assert listed.json()[0]["serviceIds"] == []
    await grant_skills(client, headers, owner["salonId"], staff.json()["id"], [service.json()["id"]])

    starts = (datetime.now(UTC) + timedelta(days=1)).replace(hour=6, minute=30, second=0, microsecond=0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "customerId": demo.json()["id"],
            "serviceId": service.json()["id"],
            "staffUserId": staff.json()["id"],
            "startsAt": starts.isoformat().replace("+00:00", "Z"),
            "isDemo": True,
        },
    )
    assert booked.status_code == 201, booked.text
    assert booked.json()["isDemo"] is True
    booked_again = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "customerId": demo.json()["id"],
            "serviceId": service.json()["id"],
            "staffUserId": staff.json()["id"],
            "startsAt": starts.isoformat().replace("+00:00", "Z"),
            "isDemo": True,
        },
    )
    assert booked_again.status_code == 201, booked_again.text
    assert booked_again.json()["id"] == booked.json()["id"]
    second = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "name": "Beard Trim",
            "category": "Hair",
            "durationMinutes": 15,
            "price": 199,
        },
    )
    assert second.status_code == 201, second.text
    await grant_skills(client, headers, owner["salonId"], staff.json()["id"], [service.json()["id"], second.json()["id"]])
    booked_second = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "customerId": demo.json()["id"],
            "serviceId": second.json()["id"],
            "staffUserId": staff.json()["id"],
            "startsAt": (starts + timedelta(minutes=30)).isoformat().replace("+00:00", "Z"),
            "isDemo": True,
        },
    )
    assert booked_second.status_code == 201, booked_second.text
    assert booked_second.json()["id"] != booked.json()["id"]
    assert booked_second.json()["isDemo"] is True

    saved = await client.patch(
        f"{API}/onboarding",
        headers=headers,
        json={"step": 7, "draft": {"book": {"customerId": demo.json()["id"]}}},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["step"] == 7

    blocked = await client.post(f"{API}/onboarding/complete", headers=headers, json={"acceptedTerms": False})
    assert blocked.status_code == 400, blocked.text
    done = await client.post(f"{API}/onboarding/complete", headers=headers, json={"acceptedTerms": True})
    assert done.status_code == 200, done.text
    assert done.json()["trialActivated"] is True
    first_start = done.json()["trialStartedAt"]
    again_done = await client.post(f"{API}/onboarding/complete", headers=headers, json={"acceptedTerms": True})
    assert again_done.status_code == 200, again_done.text
    assert again_done.json()["trialStartedAt"] == first_start

    me_after = (await client.get(f"{API}/auth/me", headers=headers)).json()
    assert me_after["termsAcceptedAt"]
    assert me_after["subscription"]["trialActivated"] is True
    assert me_after["subscription"]["status"] == "trial"

    notes = await client.get(f"{API}/notifications", headers=headers)
    assert notes.status_code == 200
    assert any(item["title"] == "Trial activated" for item in notes.json())

    removed = await client.delete(f"{API}/onboarding/demo-data", headers=headers)
    assert removed.status_code == 200, removed.text
    leftover = await client.get(f"{API}/onboarding/demo-data", headers=headers)
    assert leftover.json()["hasDemoData"] is False


async def test_permanent_delete_resets_catalogue_for_same_gmail(client):
    master = await _master(client)
    owner = await _invite_salon_owner(client, master["accessToken"])
    headers = auth(owner["token"])
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "name": "Men's Haircut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 99,
        },
    )
    assert created.status_code == 201, created.text

    sa_id = owner["user"]["id"]
    cleared = await client.put(
        f"{API}/users/{sa_id}/salons",
        headers=auth(master["accessToken"]),
        json={"salonIds": []},
    )
    assert cleared.status_code == 200, cleared.text
    removed = await client.patch(
        f"{API}/users/{sa_id}",
        headers=auth(master["accessToken"]),
        json={"isActive": False},
    )
    assert removed.status_code == 200, removed.text
    gone = await client.delete(f"{API}/users/{sa_id}", headers=auth(master["accessToken"]))
    assert gone.status_code == 204, gone.text

    leftover = await client.get(
        f"{API}/services",
        headers=auth(master["accessToken"]),
        params={"salonId": owner["salonId"]},
    )
    assert leftover.status_code == 200, leftover.text
    assert leftover.json() == []

    again = await client.post(
        f"{API}/users",
        headers=auth(master["accessToken"]),
        json={
            "fullName": "Asha Owner",
            "email": "asha-owner@lotus.glow.in",
            "phone": "9123456702",
            "role": "super_admin",
            "salonIds": [owner["salonId"]],
            "branchLimit": 1,
        },
    )
    assert again.status_code == 201, again.text
    token = last_token_from_email()
    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={"token": token, "password": PASSWORD, "salonName": "Lotus Studio"},
    )
    assert accepted.status_code == 200, accepted.text
    client.cookies.clear()
    fresh = auth(accepted.json()["accessToken"])
    services = await client.get(f"{API}/services", headers=fresh, params={"salonId": owner["salonId"]})
    assert services.status_code == 200, services.text
    assert services.json() == []
    setup = await client.get(f"{API}/onboarding", headers=fresh)
    assert setup.status_code == 200, setup.text
    assert setup.json()["services"] == []
    me = await client.get(f"{API}/auth/me", headers=fresh)
    assert me.json()["subscription"]["trialActivated"] is False


async def test_onboarding_clears_catalogue_left_from_deleted_super_admin(client):
    from datetime import timedelta
    from uuid import UUID

    from app.db.session import get_sessionmaker
    from app.models import Service, User

    master = await _master(client)
    owner = await _invite_salon_owner(client, master["accessToken"])
    headers = auth(owner["token"])
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": owner["salonId"],
            "name": "Old Haircut",
            "category": "Haircuts",
            "durationMinutes": 30,
            "price": 99,
        },
    )
    assert created.status_code == 201, created.text

    async with get_sessionmaker()() as db:
        user = await db.get(User, UUID(owner["user"]["id"]))
        service = await db.get(Service, UUID(created.json()["id"]))
        service.created_at = user.created_at - timedelta(days=2)
        await db.commit()

    setup = await client.get(f"{API}/onboarding", headers=headers)
    assert setup.status_code == 200, setup.text
    assert setup.json()["services"] == []
    services = await client.get(f"{API}/services", headers=headers, params={"salonId": owner["salonId"]})
    assert services.json() == []


async def test_onboarding_requires_staff_count_and_named_service_allocation(client):
    master = await _master(client)
    owner = await _invite_salon_owner(client, master["accessToken"])
    headers = auth(owner["token"])

    blocked_count = await client.patch(f"{API}/onboarding", headers=headers, json={"step": 4})
    assert blocked_count.status_code == 400, blocked_count.text
    assert blocked_count.json()["error"]["code"] == "staff_count_required"

    saved = await client.patch(
        f"{API}/onboarding",
        headers=headers,
        json={"step": 4, "draft": {"staffCount": 2}},
    )
    assert saved.status_code == 200, saved.text

    first = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Neha Staff",
            "phone": "9123456703",
            "role": "staff",
            "salonIds": [owner["salonId"]],
            "onboarding": True,
            "sendInvite": False,
        },
    )
    assert first.status_code == 201, first.text
    blocked_staff = await client.patch(f"{API}/onboarding", headers=headers, json={"step": 5})
    assert blocked_staff.status_code == 400, blocked_staff.text
    assert blocked_staff.json()["error"]["code"] == "staff_incomplete"

    second = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Riya Staff",
            "phone": "9123456705",
            "role": "staff",
            "salonIds": [owner["salonId"]],
            "onboarding": True,
            "sendInvite": False,
        },
    )
    assert second.status_code == 201, second.text
    again = await client.post(
        f"{API}/users",
        headers=headers,
        json={
            "fullName": "Riya Staff",
            "phone": "9123456705",
            "role": "staff",
            "salonIds": [owner["salonId"]],
            "onboarding": True,
        },
    )
    assert again.status_code == 201, again.text
    assert again.json()["id"] == second.json()["id"]

    catalogue = await client.patch(f"{API}/onboarding", headers=headers, json={"step": 5})
    assert catalogue.status_code == 200, catalogue.text

    waxing = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": owner["salonId"], "name": "Waxing", "category": "Skin", "durationMinutes": 30, "price": 499},
    )
    bridal = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": owner["salonId"], "name": "Bridal Makeup", "category": "Makeup", "durationMinutes": 60, "price": 1999},
    )
    assert waxing.status_code == 201, waxing.text
    assert bridal.status_code == 201, bridal.text

    setup = await client.get(f"{API}/onboarding", headers=headers)
    assert setup.status_code == 200, setup.text
    assert setup.json()["unassignedServices"] == ["Bridal Makeup", "Waxing"]
    staff_rows = await client.get(f"{API}/staff", headers=headers, params={"salonId": owner["salonId"]})
    assert all(row["serviceIds"] == [] for row in staff_rows.json())

    blocked_advance = await client.patch(f"{API}/onboarding", headers=headers, json={"step": 6})
    assert blocked_advance.status_code == 400, blocked_advance.text
    assert blocked_advance.json()["error"]["code"] == "services_unassigned"
    assert "Waxing" in blocked_advance.json()["error"]["message"]
    assert "Bridal Makeup" in blocked_advance.json()["error"]["message"]

    await grant_skills(client, headers, owner["salonId"], first.json()["id"], [waxing.json()["id"]])
    still_blocked = await client.post(f"{API}/onboarding/complete", headers=headers, json={"acceptedTerms": True})
    assert still_blocked.status_code == 400, still_blocked.text
    assert still_blocked.json()["error"]["code"] == "services_unassigned"
    assert "Bridal Makeup" in still_blocked.json()["error"]["message"]
    assert "Waxing" not in still_blocked.json()["error"]["message"]

    await grant_skills(
        client,
        headers,
        owner["salonId"],
        second.json()["id"],
        [bridal.json()["id"], waxing.json()["id"]],
    )
    ready = await client.patch(f"{API}/onboarding", headers=headers, json={"step": 6})
    assert ready.status_code == 200, ready.text
    done = await client.post(f"{API}/onboarding/complete", headers=headers, json={"acceptedTerms": True})
    assert done.status_code == 200, done.text
    assert done.json()["trialActivated"] is True


async def test_register_owner_still_starts_trial_immediately(client):
    from tests.conftest import register_owner

    owner = await register_owner(client, email="keep-trial@glow.in", phone="9000001213", grant_pro_plan=False)
    me = owner["user"]
    assert me["subscription"]["trialActivated"] is True
    assert me["subscription"]["trialActive"] is True
