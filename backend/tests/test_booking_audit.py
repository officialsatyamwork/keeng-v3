"""Booking rules beyond the concurrent double-booking lock."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from app.db.session import get_sessionmaker
from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

KOLKATA = ZoneInfo("Asia/Kolkata")
SLOT_TAKEN = "This time slot was just taken. Please choose another available time."


def _when(hour=14, minute=0, days=2) -> datetime:
    return (datetime.now(KOLKATA) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )


def _slot(hour=14, minute=0, days=2) -> str:
    return _when(hour, minute, days).isoformat()


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    token = owner["accessToken"]
    salon = owner["user"]["salons"][0]
    return owner, salon, auth(token)


async def _staff(client, owner_token: str, salon_id: str, email: str) -> dict:
    invited = await invite_and_accept(
        client, owner_token, email=email, role="staff", salon_ids=[salon_id]
    )
    await grant_skills(client, auth(owner_token), salon_id, invited["user"]["id"])
    return invited["user"]


async def _service(client, headers, salon_id: str, name: str, minutes: int, **extra) -> dict:
    payload = {"salonId": salon_id, "name": name, "durationMinutes": minutes, "price": 400, **extra}
    created = await client.post(f"{API}/services", headers=headers, json=payload)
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


async def test_successful_booking_uses_database_price_and_duration(client):
    owner, salon, headers = await _desk(client, "audit-ok@example.com", "Audit Ok")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-ok-stylist@example.com")
    service = await _service(
        client, headers, salon["id"], "Cut", 30, price=500, gstRate=18, gstIncluded=False
    )
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021101")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot()),
    )
    assert booked.status_code == 201, booked.text
    row = booked.json()
    assert row["durationMinutes"] == 30
    assert row["price"] == 500
    assert row["gstIncluded"] is False
    assert row["payable"] == 525
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _slot(13), "end": _slot(16)},
    )
    assert listed.status_code == 200, listed.text
    assert any(item["id"] == row["id"] for item in listed.json())


async def test_repeated_booking_request_is_rejected(client):
    owner, salon, headers = await _desk(client, "audit-repeat@example.com", "Audit Repeat")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-repeat-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021201")
    body = _book(salon["id"], guest["id"], service["id"], stylist["id"], _slot())
    first = await client.post(f"{API}/appointments", headers=headers, json=body)
    second = await client.post(f"{API}/appointments", headers=headers, json=body)
    assert first.status_code == 201, first.text
    assert second.status_code == 409, second.text
    assert second.json()["error"]["message"] == SLOT_TAKEN


async def test_slot_list_ignores_a_short_client_duration(client):
    owner, salon, headers = await _desk(client, "audit-duration@example.com", "Audit Duration")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-duration-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Colour", 60)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021301")
    starts = _slot(14, 0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], starts),
    )
    assert booked.status_code == 201, booked.text
    day = _when().date().isoformat()
    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "day": day,
            "staffUserId": stylist["id"],
            "durationMinutes": 15,
        },
    )
    assert slots.status_code == 200, slots.text
    overlap = next(
        row for row in slots.json() if row["startsAt"].startswith(_when(14, 15).strftime("%Y-%m-%dT14:15"))
        or datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "14:15"
    )
    assert overlap["bookable"] is False


async def test_invalid_service_and_foreign_customer_are_rejected(client):
    owner_a, salon_a, headers_a = await _desk(client, "audit-a@example.com", "Audit A")
    owner_b, salon_b, headers_b = await _desk(client, "audit-b@example.com", "Audit B")
    stylist_b = await _staff(client, owner_b["accessToken"], salon_b["id"], "audit-b-stylist@example.com")
    service_a = await _service(client, headers_a, salon_a["id"], "Cut A", 30)
    service_b = await _service(client, headers_b, salon_b["id"], "Cut B", 30)
    guest_a = await _customer(client, headers_a, salon_a["id"], "Guest A", "9000021401")
    guest_b = await _customer(client, headers_b, salon_b["id"], "Guest B", "9000021402")
    foreign_service = await client.post(
        f"{API}/appointments",
        headers=headers_b,
        json=_book(salon_b["id"], guest_b["id"], service_a["id"], stylist_b["id"], _slot()),
    )
    assert foreign_service.status_code == 404, foreign_service.text
    foreign_customer = await client.post(
        f"{API}/appointments",
        headers=headers_b,
        json=_book(salon_b["id"], guest_a["id"], service_b["id"], stylist_b["id"], _slot()),
    )
    assert foreign_customer.status_code == 404, foreign_customer.text


async def test_leave_and_salon_hours_block_booking(client):
    owner, salon, headers = await _desk(client, "audit-hours@example.com", "Audit Hours")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-hours-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021501")
    hours = await client.patch(
        f"{API}/salons/{salon['id']}",
        headers=headers,
        json={"opensAt": "10:00:00", "closesAt": "19:00:00"},
    )
    assert hours.status_code == 200, hours.text
    late = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(20, 0)),
    )
    assert late.status_code == 409, late.text
    assert late.json()["error"]["code"] == "salon_hours"
    day = _when().date().isoformat()
    leave = await client.post(
        f"{API}/staff/{stylist['id']}/leave",
        headers=headers,
        json={"salonId": salon["id"], "day": day},
    )
    assert leave.status_code == 201, leave.text
    away = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(14, 0)),
    )
    assert away.status_code == 409, away.text
    assert away.json()["error"]["code"] == "staff_leave"


async def test_overnight_visit_is_rejected(client):
    owner, salon, headers = await _desk(client, "audit-night@example.com", "Audit Night")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-night-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Long", 90)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021601")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(23, 0)),
    )
    assert booked.status_code == 409, booked.text
    assert booked.json()["error"]["code"] == "crosses_midnight"


async def test_home_visit_requires_service_and_stylist_flags(client):
    owner, salon, headers = await _desk(client, "audit-home@example.com", "Audit Home")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-home-stylist@example.com")
    salon_only = await _service(client, headers, salon["id"], "Salon Cut", 30)
    home_cut = await _service(client, headers, salon["id"], "Home Cut", 30, allowHomeService=True)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021701")
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            salon_only["id"],
            stylist["id"],
            _slot(),
            place="home",
            address="12 Lane",
            homeCharge=100,
        ),
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] in {"staff_not_home", "service_not_home"}
    enabled = await client.patch(
        f"{API}/staff/{stylist['id']}",
        headers=headers,
        params={"salonId": salon["id"]},
        json={"availableForHome": True},
    )
    assert enabled.status_code == 200, enabled.text
    still_blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            salon_only["id"],
            stylist["id"],
            _slot(),
            place="home",
            address="12 Lane",
            homeCharge=100,
        ),
    )
    assert still_blocked.status_code == 409, still_blocked.text
    assert still_blocked.json()["error"]["code"] == "service_not_home"
    allowed = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            home_cut["id"],
            stylist["id"],
            _slot(15, 0),
            place="home",
            address="12 Lane",
            homeCharge=100,
        ),
    )
    assert allowed.status_code == 201, allowed.text


async def test_modify_adds_another_service_to_the_visit(client):
    owner, salon, headers = await _desk(client, "audit-modify@example.com", "Audit Modify")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-modify-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    colour = await _service(client, headers, salon["id"], "Colour", 45)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021701")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], cut["id"], stylist["id"], _slot(14, 0)),
    )
    assert booked.status_code == 201, booked.text
    changed = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"serviceIds": [cut["id"], colour["id"]]},
    )
    assert changed.status_code == 200, changed.text
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _slot(13), "end": _slot(18)},
    )
    parts = sorted(listed.json(), key=lambda row: row["startsAt"])
    assert [row["serviceName"] for row in parts] == ["Cut", "Colour"]
    assert datetime.fromisoformat(parts[0]["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "14:00"
    assert datetime.fromisoformat(parts[1]["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "14:30"
    assert datetime.fromisoformat(parts[1]["endsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "15:15"
    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": cut["id"], "staffUserId": stylist["id"], "day": _when(14).date().isoformat()},
    )
    assert slots.status_code == 200, slots.text
    open_times = {
        datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M")
        for row in slots.json()
        if row.get("bookable")
    }
    assert "14:30" not in open_times
    assert "15:00" not in open_times
    assert "15:15" in open_times


async def test_reschedule_moves_every_service_in_the_visit(client):
    owner, salon, headers = await _desk(client, "audit-move@example.com", "Audit Move")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-move-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    colour = await _service(client, headers, salon["id"], "Colour", 45)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000021801")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            cut["id"],
            stylist["id"],
            _slot(14, 0),
            serviceIds=[cut["id"], colour["id"]],
        ),
    )
    assert booked.status_code == 201, booked.text
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _slot(13), "end": _slot(18)},
    )
    parts = sorted(listed.json(), key=lambda row: row["startsAt"])
    assert len(parts) == 2
    start = datetime.now(UTC) + timedelta(minutes=10)
    async with get_sessionmaker()() as db:
        first = await db.scalar(text("SELECT min(starts_at) FROM appointments WHERE salon_id = :salon"), {"salon": salon["id"]})
        delta = start - first
        await db.execute(
            text("UPDATE appointments SET starts_at = starts_at + :delta, ends_at = ends_at + :delta WHERE salon_id = :salon"),
            {"delta": delta, "salon": salon["id"]},
        )
        await db.commit()
    moved = await client.patch(
        f"{API}/appointments/{parts[0]['id']}",
        headers=headers,
        json={"startsAt": _slot(16, 0), "staffUserId": stylist["id"]},
    )
    assert moved.status_code == 200, moved.text
    after = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _slot(13), "end": _slot(19)},
    )
    times = sorted(
        datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M")
        for row in after.json()
        if row["status"] not in {"cancelled", "no_show"}
    )
    assert times == ["16:00", "16:30"]


async def test_cancel_releases_every_service_in_the_visit(client):
    owner, salon, headers = await _desk(client, "audit-cancel@example.com", "Audit Cancel")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-cancel-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    colour = await _service(client, headers, salon["id"], "Colour", 45)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000021901")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000021902")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest_a["id"],
            cut["id"],
            stylist["id"],
            _slot(14, 0),
            serviceIds=[cut["id"], colour["id"]],
        ),
    )
    assert booked.status_code == 201, booked.text
    cancelled = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200, cancelled.text
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _slot(13), "end": _slot(18)},
    )
    assert all(row["status"] == "cancelled" for row in listed.json())
    again = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_b["id"], cut["id"], stylist["id"], _slot(14, 30)),
    )
    assert again.status_code == 201, again.text


async def test_billed_visit_cannot_return_to_booked(client):
    owner, salon, headers = await _desk(client, "audit-status@example.com", "Audit Status")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "audit-status-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", "9000022001")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot()),
    )
    assert booked.status_code == 201, booked.text
    confirmed = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text
    start = datetime.now(UTC) + timedelta(minutes=10)
    async with get_sessionmaker()() as db:
        await db.execute(
            text("UPDATE appointments SET starts_at = :start, ends_at = :end WHERE id = :id"),
            {"start": start, "end": start + timedelta(minutes=30), "id": booked.json()["id"]},
        )
        await db.commit()
    done = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "completed"},
    )
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "billed"
    rewind = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "booked"},
    )
    assert rewind.status_code == 409, rewind.text
    assert rewind.json()["error"]["code"] == "bad_status"
