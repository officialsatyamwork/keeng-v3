"""Salon hours are the source of truth for desk and catalogue booking."""

from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest

from app.db.session import get_sessionmaker
from app.models import Tenant
from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

KOLKATA = ZoneInfo("Asia/Kolkata")
DUBAI = ZoneInfo("Asia/Dubai")


def _when(hour=14, minute=0, days=2, zone=KOLKATA) -> datetime:
    return (datetime.now(zone) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )


def _slot(hour=14, minute=0, days=2, zone=KOLKATA) -> str:
    return _when(hour, minute, days, zone).isoformat()


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    return owner, salon, auth(owner["accessToken"])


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


def _book(salon_id, customer_id, service_id, staff_id, starts, **extra):
    body = {
        "salonId": salon_id,
        "customerId": customer_id,
        "serviceId": service_id,
        "staffUserId": staff_id,
        "startsAt": starts,
    }
    body.update(extra)
    return body


async def _hours(client, headers, salon_id, opens, closes, **extra):
    saved = await client.patch(
        f"{API}/salons/{salon_id}",
        headers=headers,
        json={"opensAt": opens, "closesAt": closes, **extra},
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


async def _slots(client, headers, salon_id, service_id, staff_id, day, also=None):
    params = {"salonId": salon_id, "serviceId": service_id, "day": day, "staffUserId": staff_id}
    if also:
        params["alsoServiceId"] = also
    listed = await client.get(f"{API}/appointments/slots", headers=headers, params=params)
    assert listed.status_code == 200, listed.text
    return listed.json()


def _open_labels(rows):
    return [row["label"] for row in rows if row.get("bookable") is not False]


async def test_opening_and_closing_hours_drive_desk_and_catalogue_slots(client):
    owner, salon, headers = await _desk(client, "hours-open@example.com", "Hours Open")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-open-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    day = _when().date().isoformat()
    await _hours(client, headers, salon["id"], "11:00:00", "16:00:00")

    desk = await _slots(client, headers, salon["id"], service["id"], stylist["id"], day)
    public = await client.get(
        f"{API}/public/catalogue/{salon['slug']}/slots",
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    assert public.status_code == 200, public.text
    desk_open = _open_labels(desk)
    public_open = _open_labels(public.json())
    assert desk_open == public_open
    assert desk_open[0].startswith("11:00")
    assert desk_open[-1].startswith("3:30")
    assert all(not label.startswith("10:") for label in desk_open)

    await _hours(client, headers, salon["id"], "11:00:00", "15:00:00")
    later = await _slots(client, headers, salon["id"], service["id"], stylist["id"], day)
    public_later = await client.get(
        f"{API}/public/catalogue/{salon['slug']}/slots",
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    assert _open_labels(later)[-1].startswith("2:30")
    assert _open_labels(public_later.json()) == _open_labels(later)


async def test_bookings_before_open_after_close_and_overrunning_finish_are_rejected(client):
    owner, salon, headers = await _desk(client, "hours-edge@example.com", "Hours Edge")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-edge-stylist@example.com")
    short = await _service(client, headers, salon["id"], "Cut", 30)
    long = await _service(client, headers, salon["id"], "Colour", 90)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000041001")
    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00")

    early = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], short["id"], stylist["id"], _slot(9, 30)),
    )
    late = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], short["id"], stylist["id"], _slot(19, 0)),
    )
    overrun = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], long["id"], stylist["id"], _slot(18, 0)),
    )
    assert early.status_code == 409 and early.json()["error"]["code"] == "salon_hours"
    assert late.status_code == 409 and late.json()["error"]["code"] == "salon_hours"
    assert overrun.status_code == 409 and overrun.json()["error"]["code"] == "salon_hours"

    public_late = await client.post(
        f"{API}/public/catalogue/{salon['slug']}/appointments",
        json={
            "salonId": salon["id"],
            "serviceIds": [short["id"]],
            "startsAt": _slot(19, 0),
            "staffUserId": stylist["id"],
            "customerName": "Catalogue Guest",
            "customerPhone": "9000041002",
        },
    )
    assert public_late.status_code == 409, public_late.text
    assert public_late.json()["error"]["code"] == "salon_hours"


async def test_combined_service_duration_must_finish_before_closing(client):
    owner, salon, headers = await _desk(client, "hours-combo@example.com", "Hours Combo")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-combo-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    colour = await _service(client, headers, salon["id"], "Colour", 60)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000041101")
    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00")
    day = _when().date().isoformat()

    slots = await _slots(client, headers, salon["id"], cut["id"], stylist["id"], day, also=[colour["id"]])
    labels = _open_labels(slots)
    assert labels[-1].startswith("5:30")
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            cut["id"],
            stylist["id"],
            _slot(18, 0),
            serviceIds=[cut["id"], colour["id"]],
        ),
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "salon_hours"


async def test_closed_days_and_breaks_block_slots(client):
    owner, salon, headers = await _desk(client, "hours-closed@example.com", "Hours Closed")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-closed-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000041201")
    day = _when().date()
    await _hours(
        client,
        headers,
        salon["id"],
        "10:00:00",
        "19:00:00",
        closedWeekdays=[day.weekday()],
    )
    slots = await _slots(client, headers, salon["id"], service["id"], stylist["id"], day.isoformat())
    assert slots == []
    closed = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(14, 0)),
    )
    assert closed.status_code == 409, closed.text
    assert closed.json()["error"]["code"] == "salon_closed"

    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00", closedWeekdays=[])
    breaks = await client.put(
        f"{API}/staff/{stylist['id']}/breaks",
        headers=headers,
        json={
            "salonId": salon["id"],
            "breaks": [{"weekday": day.weekday(), "startTime": "13:00", "endTime": "15:00"}],
        },
    )
    assert breaks.status_code == 200, breaks.text
    during = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(14, 0)),
    )
    assert during.status_code == 409, during.text
    assert during.json()["error"]["code"] == "staff_break"


async def test_each_branch_keeps_its_own_hours(client):
    owner, salon, headers = await _desk(client, "hours-branch@example.com", "Hours Branch")
    branch = await client.post(
        f"{API}/salons",
        headers=headers,
        json={
            "name": "Hours Branch Two",
            "city": "Pune",
            "address": "FC Road",
            "phone": "9000041300",
            "opensAt": "12:00:00",
            "closesAt": "16:00:00",
        },
    )
    assert branch.status_code == 201, branch.text
    other = branch.json()
    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00")
    stylist_a = await _staff(client, owner["accessToken"], salon["id"], "hours-branch-a@example.com")
    stylist_b = await _staff(client, owner["accessToken"], other["id"], "hours-branch-b@example.com")
    service_a = await _service(client, headers, salon["id"], "Cut A", 30)
    service_b = await _service(client, headers, other["id"], "Cut B", 30)
    day = _when().date().isoformat()
    first = _open_labels(await _slots(client, headers, salon["id"], service_a["id"], stylist_a["id"], day))
    second = _open_labels(await _slots(client, headers, other["id"], service_b["id"], stylist_b["id"], day))
    assert first[0].startswith("10:00")
    assert second[0].startswith("12:00")
    assert second[-1].startswith("3:30")


async def test_stale_slot_is_rejected_after_hours_change_and_existing_booking_is_kept(client):
    owner, salon, headers = await _desk(client, "hours-stale@example.com", "Hours Stale")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-stale-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000041401")
    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00")
    kept = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(18, 0)),
    )
    assert kept.status_code == 201, kept.text
    await _hours(client, headers, salon["id"], "10:00:00", "17:00:00")

    stale = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(18, 0)),
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "salon_hours"

    listed = await client.get(f"{API}/appointments", headers=headers, params={"salonId": salon["id"]})
    assert listed.status_code == 200, listed.text
    assert any(row["id"] == kept.json()["id"] for row in listed.json())

    notes = await client.get(f"{API}/notifications", headers=headers)
    assert notes.status_code == 200, notes.text
    assert any(row["title"] == "Hours conflict" for row in notes.json())


async def test_branch_timezone_is_used_for_hours(client):
    owner, salon, headers = await _desk(client, "hours-zone@example.com", "Hours Zone")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "hours-zone-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000041501")
    await _hours(client, headers, salon["id"], "10:00:00", "19:00:00")
    async with get_sessionmaker()() as db:
        tenant = await db.get(Tenant, UUID(owner["user"]["tenant"]["id"]))
        tenant.timezone = "Asia/Dubai"
        await db.commit()

    dubai_open = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(10, 0, zone=DUBAI)),
    )
    kolkata_open = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(10, 0, zone=KOLKATA)),
    )
    assert dubai_open.status_code == 201, dubai_open.text
    assert kolkata_open.status_code == 409, kolkata_open.text
    assert kolkata_open.json()["error"]["code"] == "salon_hours"
