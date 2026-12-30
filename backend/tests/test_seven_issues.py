"""Isolated checks for packages, skills, billing, day-end, and status rules."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.db.session import get_sessionmaker
from app.models import Appointment, AppointmentStatus, AppointmentStatusEvent, CustomerPackage, Invoice
from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")
KOLKATA = ZoneInfo("Asia/Kolkata")


async def _desk(client, email: str, business: str, opens="00:00:00", closes="23:45:00"):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    headers = auth(owner["accessToken"])
    hours = await client.patch(
        f"{API}/salons/{salon['id']}",
        headers=headers,
        json={"opensAt": opens, "closesAt": closes},
    )
    assert hours.status_code == 200, hours.text
    return owner, salon, headers


async def _staff(client, owner_token: str, salon_id: str, email: str) -> dict:
    invited = await invite_and_accept(client, owner_token, email=email, role="staff", salon_ids=[salon_id])
    await grant_skills(client, auth(owner_token), salon_id, invited["user"]["id"])
    return invited["user"]


async def _biller(client, owner_token: str, salon_id: str, email: str):
    invited = await invite_and_accept(client, owner_token, email=email, role="employee", salon_ids=[salon_id])
    return auth(invited["token"])


async def _service(client, headers, salon_id: str, name: str, minutes: int, price: float) -> dict:
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": name, "durationMinutes": minutes, "price": price, "gstIncluded": True},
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


def _soon(minutes=20) -> str:
    return (datetime.now(KOLKATA) + timedelta(minutes=minutes)).replace(second=0, microsecond=0).isoformat()


def _code(response) -> str:
    return (response.json().get("error") or {}).get("code") or ""


async def test_package_covers_only_selected_services(client):
    owner, salon, headers = await _desk(client, "pkg-owner@glow.in", "Pkg Salon")
    cut = await _service(client, headers, salon["id"], "Haircut", 30, 3000)
    colour = await _service(client, headers, salon["id"], "Balayage", 90, 2999)
    guest = await _customer(client, headers, salon["id"], "Pack Guest", "9000011001")
    desk = await _biller(client, owner["accessToken"], salon["id"], "pkg-desk@glow.in")
    missing = await client.post(
        f"{API}/packages",
        headers=headers,
        json={"salonId": salon["id"], "name": "Any", "sessions": 3, "price": 2999, "validityDays": 30},
    )
    assert missing.status_code == 409, missing.text
    created = await client.post(
        f"{API}/packages",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "Balayage pack",
            "sessions": 3,
            "price": 2999,
            "validityDays": 30,
            "serviceIds": [colour["id"]],
        },
    )
    assert created.status_code == 201, created.text
    sold = await client.post(
        f"{API}/customer-packages",
        headers=headers,
        json={"customerId": guest["id"], "packageId": created.json()["id"]},
    )
    assert sold.status_code == 201, sold.text

    blocked = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "payNow": True,
            "payMethod": "package",
            "packageSessions": 1,
            "lines": [{"kind": "service", "refId": cut["id"], "qty": 1}],
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert _code(blocked) == "package_short"

    ok = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "payNow": True,
            "payMethod": "package",
            "packageSessions": 1,
            "lines": [{"kind": "service", "refId": colour["id"], "qty": 1}],
        },
    )
    assert ok.status_code == 201, ok.text
    held = await client.get(f"{API}/customer-packages?salonId={salon['id']}", headers=headers)
    row = next(item for item in held.json() if item["id"] == sold.json()["id"])
    assert row["sessionsUsed"] == 1

    again = await client.post(
        f"{API}/invoices/{ok.json()['id']}/pay",
        headers=desk,
        json={"payMethod": "package", "packageSessions": 1},
    )
    assert again.status_code == 409, again.text
    held = await client.get(f"{API}/customer-packages?salonId={salon['id']}", headers=headers)
    row = next(item for item in held.json() if item["id"] == sold.json()["id"])
    assert row["sessionsUsed"] == 1


async def test_package_visit_limit_and_expiry(client):
    owner, salon, headers = await _desk(client, "pkg-limit@glow.in", "Limit Salon")
    colour = await _service(client, headers, salon["id"], "Spa", 30, 800)
    guest = await _customer(client, headers, salon["id"], "Limit Guest", "9000011002")
    desk = await _biller(client, owner["accessToken"], salon["id"], "limit-desk@glow.in")
    created = await client.post(
        f"{API}/packages",
        headers=headers,
        json={
            "salonId": salon["id"],
            "name": "One visit",
            "sessions": 1,
            "price": 800,
            "validityDays": 10,
            "serviceIds": [colour["id"]],
        },
    )
    sold = await client.post(
        f"{API}/customer-packages",
        headers=headers,
        json={"customerId": guest["id"], "packageId": created.json()["id"]},
    )
    first = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "payNow": True,
            "payMethod": "package",
            "packageSessions": 1,
            "lines": [{"kind": "service", "refId": colour["id"], "qty": 1}],
        },
    )
    assert first.status_code == 201, first.text
    second = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "payNow": True,
            "payMethod": "package",
            "packageSessions": 1,
            "lines": [{"kind": "service", "refId": colour["id"], "qty": 1}],
        },
    )
    assert second.status_code == 409, second.text

    expired_guest = await _customer(client, headers, salon["id"], "Expired Guest", "9000011003")
    sold2 = await client.post(
        f"{API}/customer-packages",
        headers=headers,
        json={"customerId": expired_guest["id"], "packageId": created.json()["id"]},
    )
    async with get_sessionmaker()() as db:
        row = await db.get(CustomerPackage, uuid.UUID(sold2.json()["id"]))
        row.expires_at = datetime.now(UTC) - timedelta(days=1)
        await db.commit()
    expired = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": expired_guest["id"],
            "payNow": True,
            "payMethod": "package",
            "packageSessions": 1,
            "lines": [{"kind": "service", "refId": colour["id"], "qty": 1}],
        },
    )
    assert expired.status_code == 409, expired.text


async def test_staff_skills_filter_booking_paths(client):
    owner, salon, headers = await _desk(client, "skill-owner@glow.in", "Skill Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "skill-stylist@glow.in")
    other = await _staff(client, owner["accessToken"], salon["id"], "skill-other@glow.in")
    colour = await _service(client, headers, salon["id"], "Balayage", 60, 2500)
    cut = await _service(client, headers, salon["id"], "Haircut", 30, 400)
    nails = await _service(client, headers, salon["id"], "Nails", 30, 500)
    guest = await _customer(client, headers, salon["id"], "Skill Guest", "9000011004")
    cleared = await client.put(
        f"{API}/staff/{stylist['id']}/skills",
        headers=headers,
        json={"salonId": salon["id"], "serviceIds": []},
    )
    assert cleared.status_code == 200, cleared.text
    empty = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": colour["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(35),
        },
    )
    assert empty.status_code == 409, empty.text
    assert _code(empty) == "staff_skill"
    put = await client.put(
        f"{API}/staff/{stylist['id']}/skills",
        headers=headers,
        json={"salonId": salon["id"], "serviceIds": [colour["id"]], "skillTags": ["expert", "other"]},
    )
    assert put.status_code == 200, put.text
    assert put.json()["skillTags"] == ["expert", "other"]
    listed = await client.get(f"{API}/staff", headers=headers, params={"salonId": salon["id"]})
    assert listed.status_code == 200, listed.text
    saved = next(row for row in listed.json() if row["userId"] == stylist["id"])
    assert saved["skillTags"] == ["expert", "other"]
    multi = await client.put(
        f"{API}/staff/{other['id']}/skills",
        headers=headers,
        json={"salonId": salon["id"], "serviceIds": [colour["id"], cut["id"], nails["id"]]},
    )
    assert multi.status_code == 200, multi.text

    day = (datetime.now(KOLKATA) + timedelta(days=1)).date().isoformat()
    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": cut["id"], "day": day},
    )
    assert slots.status_code == 200, slots.text
    staff_ids = {row["staffUserId"] for row in slots.json() if row.get("bookable")}
    assert stylist["id"] not in staff_ids
    assert other["id"] in staff_ids

    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(40),
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert _code(blocked) == "staff_skill"

    walk = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": nails["id"],
            "staffUserId": stylist["id"],
            "source": "walk_in",
            "customerName": "Walk Skill",
            "customerPhone": "9000011005",
        },
    )
    assert walk.status_code == 409, walk.text

    public_slots = await client.get(
        f"{API}/public/catalogue/{salon['slug']}/slots",
        params={"salonId": salon["id"], "serviceId": cut["id"], "day": day, "staffUserId": stylist["id"]},
    )
    assert public_slots.status_code == 409, public_slots.text

    public_book = await client.post(
        f"{API}/public/catalogue/{salon['slug']}/appointments",
        json={
            "salonId": salon["id"],
            "serviceIds": [cut["id"]],
            "startsAt": _soon(80),
            "staffUserId": stylist["id"],
            "customerName": "Catalogue Skill",
            "customerPhone": "9000011006",
        },
    )
    assert public_book.status_code == 409, public_book.text

    allowed = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "staffUserId": other["id"],
            "startsAt": _soon(50),
        },
    )
    assert allowed.status_code == 201, allowed.text


async def test_complete_opens_unpaid_bill_once(client):
    owner, salon, headers = await _desk(client, "bill-owner@glow.in", "Bill Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "bill-stylist@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30, 300)
    desk = await _biller(client, owner["accessToken"], salon["id"], "bill-desk@glow.in")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(12),
            "customerName": "Bill Guest",
            "customerPhone": "9000011007",
        },
    )
    assert booked.status_code == 201, booked.text
    appt_id = booked.json()["id"]
    confirmed = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "confirmed"})
    assert confirmed.status_code == 200, confirmed.text
    started = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "in_service"})
    assert started.status_code == 200, started.text
    done = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "completed"})
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "billed"
    bills = await client.get(f"{API}/invoices?salonId={salon['id']}", headers=desk)
    mine = [row for row in bills.json() if row["appointmentId"] == appt_id]
    assert len(mine) == 1
    assert mine[0]["status"] == "unpaid"
    assert mine[0]["customerName"] == "Bill Guest"
    again = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "completed"})
    assert again.status_code == 200, again.text
    bills = await client.get(f"{API}/invoices?salonId={salon['id']}", headers=desk)
    mine = [row for row in bills.json() if row["appointmentId"] == appt_id]
    assert len(mine) == 1
    paid = await client.post(f"{API}/invoices/{mine[0]['id']}/pay", headers=desk, json={"payMethod": "upi"})
    assert paid.status_code == 200, paid.text
    assert paid.json()["status"] == "paid"
    dup = await client.post(f"{API}/invoices/{mine[0]['id']}/pay", headers=desk, json={"payMethod": "cash"})
    assert dup.status_code == 409, dup.text


async def test_discount_percent_and_amount_reprice_gst(client):
    owner, salon, headers = await _desk(client, "disc-owner@glow.in", "Disc Salon")
    service = await _service(client, headers, salon["id"], "Cut", 30, 300)
    guest = await _customer(client, headers, salon["id"], "Disc Guest", "9000011008")
    desk = await _biller(client, owner["accessToken"], salon["id"], "disc-desk@glow.in")
    bill = await client.post(
        f"{API}/invoices",
        headers=desk,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "payNow": False,
            "discountPercent": 10,
            "lines": [{"kind": "service", "refId": service["id"], "qty": 1}],
        },
    )
    assert bill.status_code == 201, bill.text
    assert bill.json()["discount"] > 0
    assert bill.json()["discountPercent"] == 10
    assert bill.json()["total"] < 300
    amount = await client.patch(
        f"{API}/invoices/{bill.json()['id']}/discount",
        headers=desk,
        json={"discountAmount": 50},
    )
    assert amount.status_code == 200, amount.text
    assert amount.json()["discount"] == 50
    assert amount.json()["discountPercent"] == 0
    assert amount.json()["status"] == "unpaid"
    cleared = await client.patch(
        f"{API}/invoices/{bill.json()['id']}/discount",
        headers=desk,
        json={"discountAmount": 0},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["discount"] == 0
    assert cleared.json()["discountPercent"] == 0
    assert cleared.json()["total"] == 300
    staff = await invite_and_accept(
        client, owner["accessToken"], email="disc-staff@glow.in", role="staff", salon_ids=[salon["id"]]
    )
    denied = await client.patch(
        f"{API}/invoices/{bill.json()['id']}/discount",
        headers=auth(staff["token"]),
        json={"discountPercent": 5},
    )
    assert denied.status_code in {401, 403}, denied.text
    paid = await client.post(
        f"{API}/invoices/{bill.json()['id']}/pay",
        headers=desk,
        json={"payMethod": "card"},
    )
    assert paid.status_code == 200, paid.text
    locked = await client.patch(
        f"{API}/invoices/{bill.json()['id']}/discount",
        headers=desk,
        json={"discountPercent": 20},
    )
    assert locked.status_code == 409, locked.text


async def test_unfinished_previous_day_and_status_rules(client):
    owner, salon, headers = await _desk(client, "eod-owner@glow.in", "EOD Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "eod-stylist@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30, 300)
    walk = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "source": "walk_in",
            "customerName": "Open Guest",
            "customerPhone": "9000011009",
        },
    )
    assert walk.status_code == 201, walk.text
    appt_id = walk.json()["id"]
    denied = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "no_show"})
    assert denied.status_code == 409, denied.text
    assert _code(denied) == "bad_status"

    async with get_sessionmaker()() as db:
        row = await db.get(Appointment, uuid.UUID(appt_id))
        row.starts_at = datetime.now(UTC) - timedelta(days=1, hours=2)
        row.ends_at = row.starts_at + timedelta(minutes=30)
        row.status = AppointmentStatus.in_service
        await db.commit()

    unfinished = await client.get(f"{API}/appointments/unfinished?salonId={salon['id']}", headers=headers)
    assert unfinished.status_code == 200, unfinished.text
    assert any(item["id"] == appt_id for item in unfinished.json())
    still = next(item for item in unfinished.json() if item["id"] == appt_id)
    assert still["status"] == "in_service"

    closed = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "cancelled"})
    assert closed.status_code == 200, closed.text
    unfinished = await client.get(f"{API}/appointments/unfinished?salonId={salon['id']}", headers=headers)
    assert all(item["id"] != appt_id for item in unfinished.json())

    async with get_sessionmaker()() as db:
        row = await db.get(Appointment, uuid.UUID(appt_id))
        assert row.closed_at is not None
        assert row.closed_by_id is not None
        events = (
            await db.scalars(select(AppointmentStatusEvent).where(AppointmentStatusEvent.appointment_id == row.id))
        ).all()
        assert events
        bills = (await db.scalars(select(Invoice).where(Invoice.appointment_id == row.id))).all()
        assert bills == []

    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(15),
            "customerName": "Flow Guest",
            "customerPhone": "9000011010",
        },
    )
    flow_id = booked.json()["id"]
    start_early = await client.patch(f"{API}/appointments/{flow_id}", headers=headers, json={"status": "in_service"})
    assert start_early.status_code == 409, start_early.text
    confirmed = await client.patch(f"{API}/appointments/{flow_id}", headers=headers, json={"status": "confirmed"})
    assert confirmed.status_code == 200
    cancelled = await client.patch(f"{API}/appointments/{flow_id}", headers=headers, json={"status": "cancelled"})
    assert cancelled.status_code == 200
    restart = await client.patch(f"{API}/appointments/{flow_id}", headers=headers, json={"status": "in_service"})
    assert restart.status_code == 409, restart.text


async def test_overlapping_bookings_and_late_close(client):
    owner, salon, headers = await _desk(client, "cal-owner@glow.in", "Cal Salon", opens="10:00:00", closes="22:00:00")
    first = await _staff(client, owner["accessToken"], salon["id"], "cal-a@glow.in")
    second = await _staff(client, owner["accessToken"], salon["id"], "cal-b@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 45, 400)
    salon_row = await client.get(f"{API}/salons/{salon['id']}", headers=headers)
    assert str(salon_row.json()["closesAt"]).startswith("22:00")
    start = (datetime.now(KOLKATA) + timedelta(days=1)).replace(hour=14, minute=0, second=0, microsecond=0).isoformat()
    a = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": first["id"],
            "startsAt": start,
            "customerName": "One",
            "customerPhone": "9000011011",
        },
    )
    b = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": second["id"],
            "startsAt": start,
            "customerName": "Two",
            "customerPhone": "9000011012",
        },
    )
    assert a.status_code == 201, a.text
    assert b.status_code == 201, b.text
    listed = await client.get(f"{API}/appointments?salonId={salon['id']}", headers=headers)
    ids = {row["id"] for row in listed.json()}
    assert a.json()["id"] in ids and b.json()["id"] in ids
    late = (datetime.now(KOLKATA) + timedelta(days=1)).replace(hour=21, minute=0, second=0, microsecond=0).isoformat()
    evening = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": first["id"],
            "startsAt": late,
            "customerName": "Late",
            "customerPhone": "9000011013",
        },
    )
    assert evening.status_code == 201, evening.text


async def test_concurrent_complete_and_pay(client):
    owner, salon, headers = await _desk(client, "race-owner@glow.in", "Race Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "race-stylist@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30, 300)
    desk = await _biller(client, owner["accessToken"], salon["id"], "race-desk@glow.in")
    walk = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "source": "walk_in",
            "customerName": "Race Guest",
            "customerPhone": "9000011014",
        },
    )
    appt_id = walk.json()["id"]
    first, second = await asyncio.gather(
        client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "completed"}),
        client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "completed"}),
    )
    assert {first.status_code, second.status_code} <= {200, 409}
    bills = await client.get(f"{API}/invoices?salonId={salon['id']}", headers=desk)
    mine = [row for row in bills.json() if row["appointmentId"] == appt_id]
    assert len(mine) == 1
    pay_a, pay_b = await asyncio.gather(
        client.post(f"{API}/invoices/{mine[0]['id']}/pay", headers=desk, json={"payMethod": "cash"}),
        client.post(f"{API}/invoices/{mine[0]['id']}/pay", headers=desk, json={"payMethod": "upi"}),
    )
    codes = sorted([pay_a.status_code, pay_b.status_code])
    assert codes[0] == 200
    assert codes[1] in {200, 409}
    paid = await client.get(f"{API}/invoices?salonId={salon['id']}", headers=desk)
    bill = next(row for row in paid.json() if row["id"] == mine[0]["id"])
    assert bill["status"] == "paid"


async def test_noshow_confirm_stays_confirmed(client):
    owner, salon, headers = await _desk(client, "late-owner@glow.in", "Late Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "late-stylist@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30, 300)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(20),
            "customerName": "Late Guest",
            "customerPhone": "9000011015",
        },
    )
    assert booked.status_code == 201, booked.text
    appt_id = booked.json()["id"]
    async with get_sessionmaker()() as db:
        row = await db.get(Appointment, uuid.UUID(appt_id))
        row.starts_at = datetime.now(UTC) - timedelta(hours=2)
        row.ends_at = row.starts_at + timedelta(minutes=30)
        await db.commit()

    missed = await client.get(f"{API}/appointments?salonId={salon['id']}", headers=headers)
    assert missed.status_code == 200, missed.text
    assert next(item for item in missed.json() if item["id"] == appt_id)["status"] == "no_show"

    confirmed = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "confirmed"})
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"

    listed = await client.get(f"{API}/appointments?salonId={salon['id']}", headers=headers)
    assert next(item for item in listed.json() if item["id"] == appt_id)["status"] == "confirmed"

    checked = await client.patch(f"{API}/appointments/{appt_id}", headers=headers, json={"status": "checked_in"})
    assert checked.status_code == 200, checked.text
    assert checked.json()["status"] == "checked_in"
