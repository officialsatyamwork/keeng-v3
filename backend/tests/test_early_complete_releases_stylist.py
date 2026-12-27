"""Early completion frees the stylist from the actual finish time."""

import asyncio
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select, text

from app.db.session import get_sessionmaker
from app.models import Appointment
from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

KOLKATA = ZoneInfo("Asia/Kolkata")
SLOT_TAKEN = "This time slot was just taken. Please choose another available time."


def _slot(hour=14, minute=0, days=2) -> str:
    when = (datetime.now(KOLKATA) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )
    return when.isoformat()


def _next_quarter(after: datetime) -> datetime:
    local = after.astimezone(KOLKATA).replace(second=0, microsecond=0)
    minute = ((local.minute // 15) + 1) * 15
    if minute >= 60:
        return local.replace(minute=0) + timedelta(hours=1)
    return local.replace(minute=minute)


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    headers = auth(owner["accessToken"])
    hours = await client.patch(
        f"{API}/salons/{salon['id']}",
        headers=headers,
        json={"opensAt": "00:00:00", "closesAt": "23:45:00"},
    )
    assert hours.status_code == 200, hours.text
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


def _book(salon_id, customer_id, service_id, staff_id, starts):
    return {
        "salonId": salon_id,
        "customerId": customer_id,
        "serviceId": service_id,
        "staffUserId": staff_id,
        "startsAt": starts if isinstance(starts, str) else starts.isoformat(),
    }


async def _confirm(client, headers, appointment_id: str) -> None:
    confirmed = await client.patch(
        f"{API}/appointments/{appointment_id}",
        headers=headers,
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text


async def _shift(appointment_id: str, start: datetime, end: datetime) -> None:
    async with get_sessionmaker()() as db:
        await db.execute(
            text("UPDATE appointments SET starts_at = :start, ends_at = :end WHERE id = :id"),
            {"start": start, "end": end, "id": appointment_id},
        )
        await db.commit()


async def _db_row(appointment_id: str) -> Appointment:
    async with get_sessionmaker()() as db:
        row = await db.scalar(select(Appointment).where(Appointment.id == appointment_id))
        assert row is not None
        db.expunge(row)
        return row


async def _slots(client, headers, salon_id, service_id, staff_id, day):
    listed = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon_id, "serviceId": service_id, "day": day, "staffUserId": staff_id},
    )
    assert listed.status_code == 200, listed.text
    return listed.json()


def _slot_at(rows, when: datetime):
    stamp = when.astimezone(KOLKATA).strftime("%H:%M")
    return next(
        row
        for row in rows
        if datetime.fromisoformat(row["startsAt"]).astimezone(KOLKATA).strftime("%H:%M") == stamp
    )


async def _live_visit(client, email: str, business: str, phone: str, minutes: int = 80):
    owner, salon, headers = await _desk(client, email, business)
    stylist = await _staff(client, owner["accessToken"], salon["id"], email.replace("@", "-stylist@"))
    service = await _service(client, headers, salon["id"], "Colour", minutes)
    short = await _service(client, headers, salon["id"], "Trim", 30)
    guest = await _customer(client, headers, salon["id"], "Guest", phone)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json=_book(salon["id"], guest["id"], service["id"], stylist["id"], _slot()),
    )
    assert booked.status_code == 201, booked.text
    await _confirm(client, headers, booked.json()["id"])
    now = datetime.now(KOLKATA)
    start = (now - timedelta(minutes=40)).replace(second=0, microsecond=0)
    if start.date() != now.date():
        start = now.replace(hour=0, minute=15, second=0, microsecond=0)
    end = start + timedelta(minutes=minutes)
    await _shift(booked.json()["id"], start, end)
    return {
        "owner": owner,
        "salon": salon,
        "headers": headers,
        "stylist": stylist,
        "service": service,
        "short": short,
        "guest": guest,
        "appointment_id": booked.json()["id"],
        "start": start,
        "scheduled_end": end,
    }


async def test_early_complete_frees_remaining_slots(client):
    ctx = await _live_visit(client, "early-owner@example.com", "Early Finish Salon", "9000044101")
    before = datetime.now(UTC)
    done = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    after = datetime.now(UTC)
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "billed"
    finished = datetime.fromisoformat(done.json()["endsAt"])
    assert finished <= after + timedelta(seconds=2)
    assert finished >= before - timedelta(seconds=2)
    assert finished < ctx["scheduled_end"]

    row = await _db_row(ctx["appointment_id"])
    assert row.status.value == "billed"
    assert row.ends_at < ctx["scheduled_end"]

    day = datetime.now(KOLKATA).date().isoformat()
    slots = await _slots(
        client, ctx["headers"], ctx["salon"]["id"], ctx["short"]["id"], ctx["stylist"]["id"], day
    )
    first = _next_quarter(datetime.now(KOLKATA))
    second = first + timedelta(minutes=15)
    assert first < ctx["scheduled_end"]
    assert _slot_at(slots, first)["bookable"] is True
    if second + timedelta(minutes=30) <= ctx["scheduled_end"]:
        assert _slot_at(slots, second)["bookable"] is True
    original_end = ctx["scheduled_end"].astimezone(KOLKATA).replace(second=0, microsecond=0)
    if original_end > datetime.now(KOLKATA) and original_end.minute % 15 == 0:
        end_slot = _slot_at(slots, original_end)
        assert end_slot["bookable"] is True

    listed = await client.get(
        f"{API}/appointments",
        headers=ctx["headers"],
        params={
            "salonId": ctx["salon"]["id"],
            "start": ctx["start"].isoformat(),
            "end": (ctx["scheduled_end"] + timedelta(hours=1)).isoformat(),
        },
    )
    assert listed.status_code == 200, listed.text
    shown = next(item for item in listed.json() if item["id"] == ctx["appointment_id"])
    assert shown["status"] == "billed"
    assert datetime.fromisoformat(shown["endsAt"]) < ctx["scheduled_end"]

    desk = await invite_and_accept(
        client,
        ctx["owner"]["accessToken"],
        email="early-desk@example.com",
        role="admin",
        salon_ids=[ctx["salon"]["id"]],
    )
    dash = await client.get(
        f"{API}/dashboard",
        headers=auth(desk["token"]),
        params={"salonId": ctx["salon"]["id"]},
    )
    assert dash.status_code == 200, dash.text
    today = dash.json()["todayAppointments"]
    match = next(item for item in today if item["status"] == "billed")
    assert match["staff"]

    again = await client.post(
        f"{API}/appointments",
        headers=ctx["headers"],
        json=_book(
            ctx["salon"]["id"],
            (await _customer(client, ctx["headers"], ctx["salon"]["id"], "Next Guest", "9000044102"))["id"],
            ctx["short"]["id"],
            ctx["stylist"]["id"],
            first,
        ),
    )
    assert again.status_code == 201, again.text


async def test_future_booking_and_active_visit_stay_blocked(client):
    ctx = await _live_visit(client, "keep-owner@example.com", "Keep Future Salon", "9000044201")
    later_guest = await _customer(client, ctx["headers"], ctx["salon"]["id"], "Later Guest", "9000044202")
    later = await client.post(
        f"{API}/appointments",
        headers=ctx["headers"],
        json=_book(
            ctx["salon"]["id"],
            later_guest["id"],
            ctx["short"]["id"],
            ctx["stylist"]["id"],
            ctx["scheduled_end"],
        ),
    )
    assert later.status_code == 201, later.text
    done = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    assert done.status_code == 200, done.text
    listed = await client.get(
        f"{API}/appointments",
        headers=ctx["headers"],
        params={
            "salonId": ctx["salon"]["id"],
            "start": ctx["start"].isoformat(),
            "end": (ctx["scheduled_end"] + timedelta(hours=2)).isoformat(),
        },
    )
    assert listed.status_code == 200, listed.text
    kept = next(item for item in listed.json() if item["id"] == later.json()["id"])
    assert kept["status"] == "booked"
    assert datetime.fromisoformat(kept["startsAt"]) == ctx["scheduled_end"]

    day = datetime.now(KOLKATA).date().isoformat()
    slots = await _slots(
        client, ctx["headers"], ctx["salon"]["id"], ctx["short"]["id"], ctx["stylist"]["id"], day
    )
    end_stamp = ctx["scheduled_end"].astimezone(KOLKATA).replace(second=0, microsecond=0)
    if end_stamp.minute % 15 == 0 and end_stamp > datetime.now(KOLKATA):
        assert _slot_at(slots, end_stamp)["bookable"] is False

    clash = await client.post(
        f"{API}/appointments",
        headers=ctx["headers"],
        json=_book(
            ctx["salon"]["id"],
            (await _customer(client, ctx["headers"], ctx["salon"]["id"], "Clash Guest", "9000044203"))["id"],
            ctx["short"]["id"],
            ctx["stylist"]["id"],
            ctx["scheduled_end"],
        ),
    )
    assert clash.status_code == 409, clash.text
    assert clash.json()["error"]["message"] == SLOT_TAKEN


async def test_repeated_complete_is_idempotent(client):
    ctx = await _live_visit(client, "repeat-owner@example.com", "Repeat Finish Salon", "9000044301")
    first = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    assert first.status_code == 200, first.text
    ends = first.json()["endsAt"]
    second = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "billed"
    assert second.json()["endsAt"] == ends
    row = await _db_row(ctx["appointment_id"])
    assert row.status.value == "billed"


async def test_simultaneous_booking_after_early_complete(client):
    ctx = await _live_visit(client, "race-finish-owner@example.com", "Race Finish Salon", "9000044401")
    done = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    assert done.status_code == 200, done.text
    start = _next_quarter(datetime.now(KOLKATA))
    guest_a = await _customer(client, ctx["headers"], ctx["salon"]["id"], "Race A", "9000044402")
    guest_b = await _customer(client, ctx["headers"], ctx["salon"]["id"], "Race B", "9000044403")
    payload_a = _book(ctx["salon"]["id"], guest_a["id"], ctx["short"]["id"], ctx["stylist"]["id"], start)
    payload_b = _book(ctx["salon"]["id"], guest_b["id"], ctx["short"]["id"], ctx["stylist"]["id"], start)
    results = await asyncio.gather(
        client.post(f"{API}/appointments", headers=ctx["headers"], json=payload_a),
        client.post(f"{API}/appointments", headers=ctx["headers"], json=payload_b),
    )
    codes = sorted(row.status_code for row in results)
    assert codes == [201, 409], [row.text for row in results]


async def test_complete_during_active_other_visit_does_not_free_that_chair_time(client):
    ctx = await _live_visit(client, "active-owner@example.com", "Active Chair Salon", "9000044501")
    other_guest = await _customer(client, ctx["headers"], ctx["salon"]["id"], "Other Guest", "9000044502")
    other = await client.post(
        f"{API}/appointments",
        headers=ctx["headers"],
        json=_book(
            ctx["salon"]["id"],
            other_guest["id"],
            ctx["short"]["id"],
            ctx["stylist"]["id"],
            ctx["scheduled_end"],
        ),
    )
    assert other.status_code == 201, other.text
    await _confirm(client, ctx["headers"], other.json()["id"])
    done = await client.patch(
        f"{API}/appointments/{ctx['appointment_id']}",
        headers=ctx["headers"],
        json={"status": "completed"},
    )
    assert done.status_code == 200, done.text
    still = await client.post(
        f"{API}/appointments",
        headers=ctx["headers"],
        json=_book(
            ctx["salon"]["id"],
            (await _customer(client, ctx["headers"], ctx["salon"]["id"], "Blocked Guest", "9000044503"))["id"],
            ctx["short"]["id"],
            ctx["stylist"]["id"],
            ctx["scheduled_end"],
        ),
    )
    assert still.status_code == 409, still.text
    kept = await _db_row(other.json()["id"])
    assert kept.status.value == "confirmed"
    assert kept.starts_at == ctx["scheduled_end"]


async def test_simultaneous_complete_and_booking_does_not_double_book(client):
    ctx = await _live_visit(client, "simul-owner@example.com", "Simul Finish Salon", "9000044601")
    start = _next_quarter(datetime.now(KOLKATA))
    guest = await _customer(client, ctx["headers"], ctx["salon"]["id"], "Simul Guest", "9000044602")
    complete, booked = await asyncio.gather(
        client.patch(
            f"{API}/appointments/{ctx['appointment_id']}",
            headers=ctx["headers"],
            json={"status": "completed"},
        ),
        client.post(
            f"{API}/appointments",
            headers=ctx["headers"],
            json=_book(ctx["salon"]["id"], guest["id"], ctx["short"]["id"], ctx["stylist"]["id"], start),
        ),
    )
    assert complete.status_code == 200, complete.text
    assert booked.status_code in {201, 409}, booked.text
    if booked.status_code == 409:
        retry = await client.post(
            f"{API}/appointments",
            headers=ctx["headers"],
            json=_book(ctx["salon"]["id"], guest["id"], ctx["short"]["id"], ctx["stylist"]["id"], start),
        )
        assert retry.status_code == 201, retry.text
    row = await _db_row(ctx["appointment_id"])
    assert row.status.value == "billed"
    listed = await client.get(
        f"{API}/appointments",
        headers=ctx["headers"],
        params={
            "salonId": ctx["salon"]["id"],
            "start": ctx["start"].isoformat(),
            "end": (ctx["scheduled_end"] + timedelta(hours=1)).isoformat(),
        },
    )
    occupying = [
        item
        for item in listed.json()
        if item["status"] not in {"cancelled", "no_show", "completed", "billed"}
    ]
    starts = [item["startsAt"] for item in occupying]
    assert len(starts) == len(set(starts))
