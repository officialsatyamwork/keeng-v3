"""Ten real-world booking scenarios against the isolated test database."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select, text

from app.db.session import get_sessionmaker
from app.models import Appointment, Customer, Service
from tests.conftest import API, PASSWORD, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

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
    salon = owner["user"]["salons"][0]
    return owner, salon, auth(owner["accessToken"])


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


async def _customer(client, headers, salon_id: str, name: str, phone: str, email: str | None = None) -> dict:
    body = {"salonId": salon_id, "fullName": name, "phone": phone}
    if email:
        body["email"] = email
    created = await client.post(f"{API}/customers", headers=headers, json=body)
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


async def _db_rows(salon_id: str) -> list[Appointment]:
    async with get_sessionmaker()() as db:
        rows = (
            await db.scalars(
                select(Appointment)
                .where(Appointment.salon_id == uuid.UUID(salon_id))
                .order_by(Appointment.starts_at)
            )
        ).all()
        return list(rows)


async def _list(client, headers, salon_id: str, start: str, end: str) -> list[dict]:
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon_id, "start": start, "end": end},
    )
    assert listed.status_code == 200, listed.text
    return listed.json()


async def test_scenario_1_normal_customer_booking(client):
    owner, salon, headers = await _desk(client, "qa1-owner@example.com", "QA One Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa1-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30, price=800)
    guest = await _customer(
        client, headers, salon["id"], "Asha Mehta", "9000031101", "asha.qa1@example.com"
    )
    starts = _slot(11, 0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], starts),
    )
    assert booked.status_code == 201, booked.text
    row = booked.json()
    assert row["status"] == "booked"
    assert row["price"] == 800
    assert row["payable"] == 800
    assert row["durationMinutes"] == 30
    assert row["staffUserId"] == stylist["id"]
    assert row["customerId"] == guest["id"]
    ends = datetime.fromisoformat(row["endsAt"])
    start = datetime.fromisoformat(row["startsAt"])
    assert (ends - start) == timedelta(minutes=30)

    listed = await _list(client, headers, salon["id"], _slot(10), _slot(13))
    assert len(listed) == 1
    visits = await client.get(f"{API}/customers/{guest['id']}/visits", headers=headers)
    assert visits.status_code == 200, visits.text
    assert visits.json()[0]["id"] == row["id"]
    dash = await client.get(f"{API}/dashboard", headers=headers, params={"salonId": salon["id"]})
    assert dash.status_code == 200, dash.text

    db_rows = await _db_rows(salon["id"])
    assert len(db_rows) == 1
    assert str(db_rows[0].customer_id) == guest["id"]
    assert str(db_rows[0].service_id) == service["id"]
    assert str(db_rows[0].staff_user_id) == stylist["id"]
    assert db_rows[0].status.value == "booked"
    assert db_rows[0].tenant_id is not None

    registered = await client.post(
        f"{API}/auth/register/customer",
        json={
            "name": "Asha Mehta",
            "email": "asha.qa1@example.com",
            "phone": "9000031101",
            "password": PASSWORD,
            "dateOfBirth": "1994-03-12",
        },
    )
    assert registered.status_code == 201, registered.text
    history = await client.get(
        f"{API}/appointments",
        headers=auth(registered.json()["accessToken"]),
        params={"start": _slot(10), "end": _slot(13)},
    )
    assert history.status_code == 200, history.text
    assert any(item["id"] == row["id"] for item in history.json())


async def test_scenario_2_multiple_services_duration_and_gst(client):
    owner, salon, headers = await _desk(client, "qa2-owner@example.com", "QA Two Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa2-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Haircut", 30, price=500, gstRate=18, gstIncluded=True)
    wash = await _service(client, headers, salon["id"], "Hair Wash", 15, price=200, gstRate=18, gstIncluded=False)
    spa = await _service(client, headers, salon["id"], "Hair Spa", 45, price=1000, gstRate=18, gstIncluded=True)
    guest = await _customer(client, headers, salon["id"], "Riya Shah", "9000031201")
    starts = _slot(14, 0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            cut["id"],
            stylist["id"],
            starts,
            serviceIds=[cut["id"], wash["id"], spa["id"]],
        ),
    )
    assert booked.status_code == 201, booked.text
    listed = await _list(client, headers, salon["id"], _slot(13), _slot(17))
    assert len(listed) == 3
    assert sum(row["durationMinutes"] for row in listed) == 90
    assert [row["price"] for row in listed] == [500, 200, 1000]
    assert [row["payable"] for row in listed] == [500, 210, 1000]
    assert sum(row["payable"] for row in listed) == 1710
    times = [
        datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M")
        for row in listed
    ]
    assert times == ["14:00", "14:30", "14:45"]
    last_end = datetime.fromisoformat(listed[-1]["endsAt"]).astimezone(KOLKATA).strftime("%H:%M")
    assert last_end == "15:30"
    keys = {row["notes"].split("__")[1] for row in listed}
    assert len(keys) == 1

    db_rows = await _db_rows(salon["id"])
    assert len(db_rows) == 3
    assert {str(row.service_id) for row in db_rows} == {cut["id"], wash["id"], spa["id"]}
    assert all(row.customer_id == db_rows[0].customer_id for row in db_rows)
    span = db_rows[-1].ends_at - db_rows[0].starts_at
    assert span == timedelta(minutes=90)


async def test_scenario_3_double_booking_from_two_sessions(client):
    owner, salon, headers = await _desk(client, "qa3-owner@example.com", "QA Three Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa3-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30, price=600)
    first = await _customer(client, headers, salon["id"], "Guest One", "9000031301")
    second = await _customer(client, headers, salon["id"], "Guest Two", "9000031302")
    starts = _slot(15, 0)
    day = _when(15, 0).date().isoformat()
    before = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    assert before.status_code == 200, before.text
    assert any(
        datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "15:00" and row["bookable"]
        for row in before.json()
    )

    results = await asyncio.gather(
        client.post(
            f"{API}/appointments",
            headers=headers,
            json=_book(salon["id"], first["id"], service["id"], stylist["id"], starts),
        ),
        client.post(
            f"{API}/appointments",
            headers=headers,
            json=_book(salon["id"], second["id"], service["id"], stylist["id"], starts),
        ),
    )
    codes = sorted(row.status_code for row in results)
    assert codes == [201, 409], [row.text for row in results]
    loser = next(row for row in results if row.status_code == 409)
    assert loser.json()["error"]["code"] == "staff_busy"
    assert loser.json()["error"]["message"] == SLOT_TAKEN

    after = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    taken = next(
        row
        for row in after.json()
        if datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "15:00"
    )
    assert taken["bookable"] is False
    db_rows = [row for row in await _db_rows(salon["id"]) if row.status.value not in {"cancelled", "no_show"}]
    assert len(db_rows) == 1


async def test_scenario_4_leave_and_break_block_slots(client):
    owner, salon, headers = await _desk(client, "qa4-owner@example.com", "QA Four Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa4-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30)
    guest = await _customer(client, headers, salon["id"], "Leave Guest", "9000031401")
    day = _when().date()
    leave = await client.post(
        f"{API}/staff/{stylist['id']}/leave",
        headers=headers,
        json={"salonId": salon["id"], "day": day.isoformat()},
    )
    assert leave.status_code == 201, leave.text
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(14, 0)),
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "staff_leave"
    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "day": day.isoformat(),
            "staffUserId": stylist["id"],
        },
    )
    assert slots.status_code == 200, slots.text
    assert all(row["bookable"] is False for row in slots.json())
    assert all(row["closedReason"] == "leave" for row in slots.json())
    assert await _db_rows(salon["id"]) == []

    other_day = _when(days=3)
    breaks = await client.put(
        f"{API}/staff/{stylist['id']}/breaks",
        headers=headers,
        json={
            "salonId": salon["id"],
            "breaks": [{"weekday": other_day.weekday(), "startTime": "13:00", "endTime": "14:00"}],
        },
    )
    assert breaks.status_code == 200, breaks.text
    during_break = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(13, 30, days=3)),
    )
    assert during_break.status_code == 409, during_break.text
    assert during_break.json()["error"]["code"] == "staff_break"
    break_slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "day": other_day.date().isoformat(),
            "staffUserId": stylist["id"],
        },
    )
    assert break_slots.status_code == 200, break_slots.text
    during = next(
        row
        for row in break_slots.json()
        if datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "13:30"
    )
    assert during["bookable"] is False
    assert during["closedReason"] == "break"
    after_break = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot(14, 0, days=3)),
    )
    assert after_break.status_code == 201, after_break.text
    db_rows = await _db_rows(salon["id"])
    assert len(db_rows) == 1


async def test_scenario_5_back_to_back_and_overlap_rules(client):
    owner, salon, headers = await _desk(client, "qa5-owner@example.com", "QA Five Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa5-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30)
    guest_a = await _customer(client, headers, salon["id"], "Guest A", "9000031501")
    guest_b = await _customer(client, headers, salon["id"], "Guest B", "9000031502")
    guest_c = await _customer(client, headers, salon["id"], "Guest C", "9000031503")
    first = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_a["id"], service["id"], stylist["id"], _slot(14, 0)),
    )
    assert first.status_code == 201, first.text
    adjacent = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_b["id"], service["id"], stylist["id"], _slot(14, 30)),
    )
    assert adjacent.status_code == 201, adjacent.text
    overlap = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_c["id"], service["id"], stylist["id"], _slot(14, 15)),
    )
    assert overlap.status_code == 409, overlap.text
    assert overlap.json()["error"]["message"] == SLOT_TAKEN
    db_rows = [row for row in await _db_rows(salon["id"]) if row.status.value == "booked"]
    assert len(db_rows) == 2
    assert db_rows[0].ends_at == db_rows[1].starts_at


async def test_scenario_6_cancellation_releases_slot_and_history(client):
    owner, salon, headers = await _desk(client, "qa6-owner@example.com", "QA Six Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa6-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30)
    guest_a = await _customer(client, headers, salon["id"], "Cancel Guest", "9000031601")
    guest_b = await _customer(client, headers, salon["id"], "Rebook Guest", "9000031602")
    starts = _slot(16, 0)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_a["id"], service["id"], stylist["id"], starts),
    )
    assert booked.status_code == 201, booked.text
    cancelled = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    listed = await _list(client, headers, salon["id"], _slot(15), _slot(18))
    assert listed[0]["status"] == "cancelled"
    visits = await client.get(f"{API}/customers/{guest_a['id']}/visits", headers=headers)
    assert visits.json()[0]["status"] == "cancelled"
    day = _when(16, 0).date().isoformat()
    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    open_slot = next(
        row
        for row in slots.json()
        if datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "16:00"
    )
    assert open_slot["bookable"] is True
    again = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest_b["id"], service["id"], stylist["id"], starts),
    )
    assert again.status_code == 201, again.text
    db_rows = await _db_rows(salon["id"])
    assert sorted(row.status.value for row in db_rows) == ["booked", "cancelled"]


async def test_scenario_7_reschedule_releases_old_slot(client):
    owner, salon, headers = await _desk(client, "qa7-owner@example.com", "QA Seven Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa7-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Haircut", 30)
    wash = await _service(client, headers, salon["id"], "Hair Wash", 15)
    guest = await _customer(client, headers, salon["id"], "Move Guest", "9000031701")
    other = await _customer(client, headers, salon["id"], "Other Guest", "9000031702")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            cut["id"],
            stylist["id"],
            _slot(11, 0),
            serviceIds=[cut["id"], wash["id"]],
        ),
    )
    assert booked.status_code == 201, booked.text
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
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"startsAt": _slot(17, 0, days=3), "staffUserId": stylist["id"]},
    )
    assert moved.status_code == 200, moved.text
    listed = await _list(client, headers, salon["id"], _slot(10, days=2), _slot(19, days=3))
    active = [row for row in listed if row["status"] != "cancelled"]
    times = sorted(
        datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%Y-%m-%d %H:%M")
        for row in active
    )
    new_day = _when(days=3).date().isoformat()
    assert times == [f"{new_day} 17:00", f"{new_day} 17:30"]
    old_slot = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], other["id"], cut["id"], stylist["id"], _slot(11, 0)),
    )
    assert old_slot.status_code == 201, old_slot.text
    clash = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], other["id"], cut["id"], stylist["id"], _slot(17, 0, days=3)),
    )
    assert clash.status_code == 409, clash.text
    db_rows = await _db_rows(salon["id"])
    moved_rows = [row for row in db_rows if str(row.customer_id) == guest["id"]]
    assert len(moved_rows) == 2
    assert all(row.starts_at.astimezone(KOLKATA).date().isoformat() == new_day for row in moved_rows)


async def test_trial_salon_can_mark_stylist_available_for_home(client):
    owner = await register_owner(
        client, email="qa8-trial@example.com", business="QA Eight Trial", grant_pro_plan=False
    )
    salon = owner["user"]["salons"][0]
    headers = auth(owner["accessToken"])
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa8-trial-stylist@example.com")
    enabled = await client.patch(
        f"{API}/staff/{stylist['id']}",
        headers=headers,
        params={"salonId": salon["id"]},
        json={"availableForHome": True},
    )
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["availableForHome"] is True
    payroll = await client.patch(
        f"{API}/staff/{stylist['id']}",
        headers=headers,
        params={"salonId": salon["id"]},
        json={"commissionPercent": 12},
    )
    assert payroll.status_code == 403, payroll.text


async def test_scenario_8_home_service_enabled_and_disabled(client):
    owner, salon, headers = await _desk(client, "qa8-owner@example.com", "QA Eight Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa8-stylist@example.com")
    salon_only = await _service(client, headers, salon["id"], "Salon Cut", 30)
    home_cut = await _service(client, headers, salon["id"], "Home Cut", 30, allowHomeService=True)
    guest = await _customer(client, headers, salon["id"], "Home Guest", "9000031801")
    enabled = await client.patch(
        f"{API}/staff/{stylist['id']}",
        headers=headers,
        params={"salonId": salon["id"]},
        json={"availableForHome": True},
    )
    assert enabled.status_code == 200, enabled.text

    salon_home = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            salon_only["id"],
            stylist["id"],
            _slot(12, 0),
            place="home",
            address="12 Lane",
            homeCharge=150,
        ),
    )
    assert salon_home.status_code == 409, salon_home.text
    assert salon_home.json()["error"]["code"] == "service_not_home"

    home_ok = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            home_cut["id"],
            stylist["id"],
            _slot(12, 0),
            place="home",
            address="12 Lane",
            homeCharge=150,
        ),
    )
    assert home_ok.status_code == 201, home_ok.text
    assert home_ok.json()["place"] == "home"
    buffered = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], home_cut["id"], stylist["id"], _slot(12, 30)),
    )
    assert buffered.status_code == 409, buffered.text

    turned_off = await client.patch(
        f"{API}/salons/{salon['id']}",
        headers=headers,
        json={"offersHomeService": False},
    )
    assert turned_off.status_code == 200, turned_off.text
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(
            salon["id"],
            guest["id"],
            home_cut["id"],
            stylist["id"],
            _slot(16, 0),
            place="home",
            address="12 Lane",
            homeCharge=150,
        ),
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "home_off"
    db_rows = await _db_rows(salon["id"])
    assert len(db_rows) == 1
    assert db_rows[0].place == "home"


async def test_scenario_9_tenants_and_branches_stay_isolated(client):
    owner_a, salon_a, headers_a = await _desk(client, "qa9-a@example.com", "QA Nine A")
    owner_b, salon_b, headers_b = await _desk(client, "qa9-b@example.com", "QA Nine B")
    branch = await client.post(
        f"{API}/salons",
        headers=headers_a,
        json={"name": "QA Nine A Branch", "city": "Pune", "address": "FC Road", "phone": "9000031909"},
    )
    assert branch.status_code == 201, branch.text
    salon_branch = branch.json()
    stylist_a = await _staff(client, owner_a["accessToken"], salon_a["id"], "qa9-a-stylist@example.com")
    stylist_b = await _staff(client, owner_b["accessToken"], salon_b["id"], "qa9-b-stylist@example.com")
    stylist_branch = await _staff(
        client, owner_a["accessToken"], salon_branch["id"], "qa9-branch-stylist@example.com"
    )
    service_a = await _service(client, headers_a, salon_a["id"], "Cut A", 30, price=400)
    service_b = await _service(client, headers_b, salon_b["id"], "Cut B", 30, price=900)
    service_branch = await _service(client, headers_a, salon_branch["id"], "Cut Branch", 45, price=700)
    guest_a = await _customer(client, headers_a, salon_a["id"], "Guest A", "9000031901")
    guest_b = await _customer(client, headers_b, salon_b["id"], "Guest B", "9000031902")
    starts = _slot(14, 0)

    booked_a = await client.post(
        f"{API}/appointments",
        headers=headers_a,
        json=_book(salon_a["id"], guest_a["id"], service_a["id"], stylist_a["id"], starts),
    )
    booked_b = await client.post(
        f"{API}/appointments",
        headers=headers_b,
        json=_book(salon_b["id"], guest_b["id"], service_b["id"], stylist_b["id"], starts),
    )
    booked_branch = await client.post(
        f"{API}/appointments",
        headers=headers_a,
        json=_book(salon_branch["id"], guest_a["id"], service_branch["id"], stylist_branch["id"], _slot(16, 0)),
    )
    assert booked_a.status_code == 201, booked_a.text
    assert booked_b.status_code == 201, booked_b.text
    assert booked_branch.status_code == 201, booked_branch.text

    mixed_service = await client.post(
        f"{API}/appointments",
        headers=headers_a,
        json=_book(salon_a["id"], guest_a["id"], service_b["id"], stylist_a["id"], _slot(18, 0)),
    )
    mixed_customer = await client.post(
        f"{API}/appointments",
        headers=headers_b,
        json=_book(salon_b["id"], guest_a["id"], service_b["id"], stylist_b["id"], _slot(18, 0)),
    )
    mixed_staff = await client.post(
        f"{API}/appointments",
        headers=headers_a,
        json=_book(salon_a["id"], guest_a["id"], service_a["id"], stylist_b["id"], _slot(18, 0)),
    )
    assert mixed_service.status_code == 404, mixed_service.text
    assert mixed_customer.status_code == 404, mixed_customer.text
    assert mixed_staff.status_code == 404, mixed_staff.text

    list_a = await _list(client, headers_a, salon_a["id"], _slot(10), _slot(19))
    list_b = await _list(client, headers_b, salon_b["id"], _slot(10), _slot(19))
    assert {row["salonId"] for row in list_a} == {salon_a["id"]}
    assert {row["salonId"] for row in list_b} == {salon_b["id"]}
    assert list_a[0]["price"] == 400
    assert list_b[0]["price"] == 900

    async with get_sessionmaker()() as db:
        rows = (await db.scalars(select(Appointment))).all()
        assert len(rows) == 3
        for row in rows:
            salon = salon_a if str(row.salon_id) == salon_a["id"] else (
                salon_b if str(row.salon_id) == salon_b["id"] else salon_branch
            )
            service = await db.get(Service, row.service_id)
            customer = await db.get(Customer, row.customer_id)
            assert service.salon_id == row.salon_id
            assert row.tenant_id == service.tenant_id
            if str(row.salon_id) != salon_branch["id"]:
                assert customer.id in {uuid.UUID(guest_a["id"]), uuid.UUID(guest_b["id"])}
            assert salon["id"] == str(row.salon_id)


async def test_scenario_10_repeats_invalid_ids_stale_slots_and_rollback(client):
    owner, salon, headers = await _desk(client, "qa10-owner@example.com", "QA Ten Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "qa10-stylist@example.com")
    service = await _service(client, headers, salon["id"], "Haircut", 30)
    extra = await _service(client, headers, salon["id"], "Hair Spa", 45)
    guest = await _customer(client, headers, salon["id"], "Repeat Guest", "9000032001")
    starts = _slot(14, 0)
    body = _book(salon["id"], guest["id"], service["id"], stylist["id"], starts)

    first = await client.post(f"{API}/appointments", headers=headers, json=body)
    second = await client.post(f"{API}/appointments", headers=headers, json=body)
    assert first.status_code == 201, first.text
    assert second.status_code == 409, second.text
    assert second.json()["error"]["message"] == SLOT_TAKEN

    missing = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], str(uuid.uuid4()), stylist["id"], _slot(16, 0)),
    )
    assert missing.status_code == 404, missing.text

    deleted = await client.delete(f"{API}/services/{extra['id']}", headers=headers)
    assert deleted.status_code == 204, deleted.text
    gone = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], extra["id"], stylist["id"], _slot(16, 0)),
    )
    assert gone.status_code == 404, gone.text

    day = _when().date().isoformat()
    stale = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": service["id"], "day": day, "staffUserId": stylist["id"]},
    )
    stale_open = next(
        row
        for row in stale.json()
        if datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == "14:00"
    )
    assert stale_open["bookable"] is False

    other = await _customer(client, headers, salon["id"], "Rollback Guest", "9000032002")
    wash = await _service(client, headers, salon["id"], "Hair Wash", 15)
    calls = {"n": 0}
    real_flush = __import__("app.api.routes.bookings", fromlist=["_flush_booking"])._flush_booking

    async def flaky(db):
        calls["n"] += 1
        if calls["n"] >= 2:
            raise RuntimeError("simulated booking write failure")
        await real_flush(db)

    with patch("app.api.routes.bookings._flush_booking", new=AsyncMock(side_effect=flaky)):
        with pytest.raises(RuntimeError, match="simulated booking write failure"):
            await client.post(
                f"{API}/appointments",
                headers=headers,
                json=_book(
                    salon["id"],
                    other["id"],
                    service["id"],
                    stylist["id"],
                    _slot(17, 0),
                    serviceIds=[service["id"], wash["id"]],
                ),
            )
    db_rows = await _db_rows(salon["id"])
    occupying = [row for row in db_rows if row.status.value not in {"cancelled", "no_show"}]
    assert len(occupying) == 1
    assert str(occupying[0].customer_id) == guest["id"]
