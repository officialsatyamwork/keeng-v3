"""Live stylist availability, walk-ins, booking sources, and Finish & Bill."""

import asyncio
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")
KOLKATA = ZoneInfo("Asia/Kolkata")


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
    invited = await invite_and_accept(client, owner_token, email=email, role="staff", salon_ids=[salon_id])
    await grant_skills(client, auth(owner_token), salon_id, invited["user"]["id"])
    return invited["user"]


async def _biller(client, owner_token: str, salon_id: str, email: str) -> dict:
    invited = await invite_and_accept(client, owner_token, email=email, role="employee", salon_ids=[salon_id])
    return auth(invited["token"])


async def _service(client, headers, salon_id: str, name: str, minutes: int, price: int = 400) -> dict:
    created = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": name, "durationMinutes": minutes, "price": price},
    )
    assert created.status_code == 201, created.text
    await add_skill_to_salon_staff(client, headers, salon_id, created.json()["id"])
    return created.json()


def _future(hours=26) -> str:
    when = datetime.now(KOLKATA) + timedelta(hours=hours)
    return when.replace(minute=0, second=0, microsecond=0).isoformat()


def _soon(minutes=10) -> str:
    return (datetime.now(KOLKATA) + timedelta(minutes=minutes)).replace(second=0, microsecond=0).isoformat()


async def test_walk_in_without_customer_starts_in_service_and_marks_busy(client):
    owner, salon, headers = await _desk(client, "walkin-anon@glow.in", "Walkin Anon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "walkin-anon-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    created = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "in_service"
    assert body["source"] == "walk_in"
    assert body["customerName"] == "Walk-in"
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    assert live.status_code == 200, live.text
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["status"] == "busy"
    assert card["customer"] == "Walk-in"
    assert any(row["id"] == body["id"] for row in live.json()["activeServices"])


async def test_unnamed_walk_ins_reuse_one_customer(client):
    owner, salon, headers = await _desk(client, "walkin-reuse@glow.in", "Walkin Reuse")
    first_staff = await _staff(client, owner["accessToken"], salon["id"], "walkin-reuse-a@glow.in")
    second_staff = await _staff(client, owner["accessToken"], salon["id"], "walkin-reuse-b@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    first = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": first_staff["id"], "source": "walk_in"},
    )
    second = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": second_staff["id"], "source": "walk_in"},
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["customerId"] == second.json()["customerId"]
    listed = await client.get(f"{API}/customers", headers=headers, params={"salonId": salon["id"]})
    assert listed.status_code == 200, listed.text
    walk_ins = [row for row in listed.json() if row["fullName"] == "Walk-in"]
    assert len(walk_ins) == 1
    assert walk_ins[0]["phone"] is None


async def test_walk_in_with_customer_details(client):
    owner, salon, headers = await _desk(client, "walkin-named@glow.in", "Walkin Named")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "walkin-named-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    created = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "source": "walk_in",
            "customerName": "Riya",
            "customerPhone": "9876503301",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["customerName"] == "Riya"
    assert created.json()["customerPhone"] == "9876503301"


async def test_two_walk_ins_cannot_take_the_same_stylist(client):
    owner, salon, headers = await _desk(client, "walkin-race@glow.in", "Walkin Race")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "walkin-race-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    payload = {"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"}
    first, second = await asyncio.gather(
        client.post(f"{API}/appointments", headers=headers, json=payload),
        client.post(f"{API}/appointments", headers=headers, json=payload),
    )
    codes = sorted([first.status_code, second.status_code])
    assert codes == [201, 409], (first.text, second.text)
    failed = first if first.status_code == 409 else second
    assert "available" in failed.json()["error"]["message"].lower() or failed.json()["error"]["code"] == "staff_busy"


async def test_two_sessions_cannot_start_the_same_stylist(client):
    owner, salon, headers = await _desk(client, "start-race@glow.in", "Start Race")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "start-race-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    first = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(8),
            "source": "phone",
            "customerName": "One",
            "customerPhone": "9876503311",
        },
    )
    second = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(50),
            "source": "phone",
            "customerName": "Two",
            "customerPhone": "9876503312",
        },
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    for row in (first, second):
        confirmed = await client.patch(f"{API}/appointments/{row.json()['id']}", headers=headers, json={"status": "confirmed"})
        assert confirmed.status_code == 200, confirmed.text
    started = await client.patch(f"{API}/appointments/{first.json()['id']}", headers=headers, json={"status": "in_service"})
    assert started.status_code == 200, started.text
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"},
    )
    assert blocked.status_code == 409, blocked.text
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["status"] == "busy"


async def test_appointment_confirm_start_and_finish_bill(client):
    owner, salon, headers = await _desk(client, "life-cycle@glow.in", "Life Cycle")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "life-cycle-staff@glow.in")
    desk = await _biller(client, owner["accessToken"], salon["id"], "life-cycle-desk@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30, price=99)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(10),
            "source": "phone",
            "customerName": "Asha",
            "customerPhone": "9876503302",
        },
    )
    assert booked.status_code == 201, booked.text
    assert booked.json()["status"] == "booked"
    assert booked.json()["source"] == "phone"
    confirmed = await client.patch(f"{API}/appointments/{booked.json()['id']}", headers=headers, json={"status": "confirmed"})
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"
    started = await client.patch(f"{API}/appointments/{booked.json()['id']}", headers=headers, json={"status": "in_service"})
    assert started.status_code == 200, started.text
    assert started.json()["status"] == "in_service"
    finished = await client.patch(f"{API}/appointments/{booked.json()['id']}", headers=headers, json={"status": "completed"})
    assert finished.status_code == 200, finished.text
    assert finished.json()["status"] == "billed"
    again = await client.patch(f"{API}/appointments/{booked.json()['id']}", headers=headers, json={"status": "completed"})
    assert again.status_code in {200, 409}
    bills = await client.get(f"{API}/invoices", headers=desk, params={"salonId": salon["id"]})
    assert bills.status_code == 200, bills.text
    mine = [row for row in bills.json() if row.get("appointmentId") == booked.json()["id"]]
    assert len(mine) == 1
    assert mine[0]["gst"] >= 0
    assert mine[0]["total"] == 99
    assert mine[0]["source"] == "phone"
    paid = await client.post(f"{API}/invoices/{mine[0]['id']}/pay", headers=desk, json={"payMethod": "upi"})
    assert paid.status_code == 200, paid.text
    assert paid.json()["status"] == "paid"


async def test_walk_in_finish_releases_stylist_and_blocks_duplicate_bill(client):
    owner, salon, headers = await _desk(client, "walkin-bill@glow.in", "Walkin Bill")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "walkin-bill-staff@glow.in")
    desk = await _biller(client, owner["accessToken"], salon["id"], "walkin-bill-desk@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 45, price=99)
    created = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"},
    )
    assert created.status_code == 201, created.text
    done = await client.patch(f"{API}/appointments/{created.json()['id']}", headers=headers, json={"status": "completed"})
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "billed"
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["status"] == "free"
    again = await client.patch(f"{API}/appointments/{created.json()['id']}", headers=headers, json={"status": "completed"})
    assert again.status_code in {200, 409}
    bills = await client.get(f"{API}/invoices", headers=desk, params={"salonId": salon["id"]})
    assert bills.status_code == 200, bills.text
    mine = [row for row in bills.json() if row.get("appointmentId") == created.json()["id"]]
    assert len(mine) == 1
    assert mine[0]["total"] == 99
    assert mine[0]["source"] == "walk_in"


async def test_booking_sources_are_stored_and_reported(client):
    owner, salon, headers = await _desk(client, "sources@glow.in", "Sources Salon")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "sources-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    sources = ["desk", "phone", "whatsapp", "online", "online_platform", "walk_in"]
    for index, source in enumerate(sources):
        payload = {
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "source": source,
            "customerName": f"Guest {index}",
            "customerPhone": f"98765034{index:02d}",
        }
        if source != "walk_in":
            payload["startsAt"] = (datetime.now(KOLKATA) + timedelta(days=2, hours=index)).replace(minute=0, second=0, microsecond=0).isoformat()
        created = await client.post(f"{API}/appointments", headers=headers, json=payload)
        assert created.status_code == 201, created.text
        assert created.json()["source"] == source
    listed = await client.get(f"{API}/appointments", headers=headers, params={"salonId": salon["id"]})
    assert listed.status_code == 200, listed.text
    for source in sources:
        matched = [row for row in listed.json() if row["source"] == source]
        assert matched, source
        assert all(row["source"] == source for row in matched)
    report = await client.get(f"{API}/reports", headers=headers, params={"salonId": salon["id"], "days": 30})
    assert report.status_code == 200, report.text
    counted = {row["source"]: row["count"] for row in report.json()["sources"]}
    for source in sources:
        assert counted.get(source, 0) >= 1


async def test_cancel_reschedule_noshow_and_future_appointment_keep_availability(client):
    owner, salon, headers = await _desk(client, "cancel-free@glow.in", "Cancel Free")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "cancel-free-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _future(30),
            "source": "phone",
            "customerName": "Neha",
            "customerPhone": "9876503303",
        },
    )
    assert booked.status_code == 201, booked.text
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["status"] == "free"
    assert card["nextStartsAt"]
    moved = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=headers,
        json={"startsAt": _future(32)},
    )
    assert moved.status_code == 200, moved.text
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["nextStartsAt"]
    cancelled = await client.patch(f"{API}/appointments/{booked.json()['id']}", headers=headers, json={"status": "cancelled"})
    assert cancelled.status_code == 200, cancelled.text
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["nextStartsAt"] is None

    missed = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": stylist["id"],
            "startsAt": _soon(10),
            "source": "whatsapp",
            "customerName": "Missed",
            "customerPhone": "9876503304",
        },
    )
    assert missed.status_code == 201, missed.text
    confirmed = await client.patch(f"{API}/appointments/{missed.json()['id']}", headers=headers, json={"status": "confirmed"})
    assert confirmed.status_code == 200, confirmed.text
    no_show = await client.patch(f"{API}/appointments/{missed.json()['id']}", headers=headers, json={"status": "no_show"})
    assert no_show.status_code == 200, no_show.text
    assert no_show.json()["status"] == "no_show"
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    assert card["status"] == "free"


async def test_leave_blocks_walk_in(client):
    owner, salon, headers = await _desk(client, "leave-walk@glow.in", "Leave Walk")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "leave-walk-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    leave = await client.post(
        f"{API}/staff/{stylist['id']}/leave",
        headers=headers,
        json={"salonId": salon["id"], "day": datetime.now(KOLKATA).date().isoformat()},
    )
    assert leave.status_code == 201, leave.text
    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"},
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] in {"staff_leave", "staff_busy"}


async def test_multi_service_walk_in_uses_combined_duration(client):
    owner, salon, headers = await _desk(client, "walkin-multi@glow.in", "Walkin Multi")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "walkin-multi-staff@glow.in")
    first = await _service(client, headers, salon["id"], "Cut", 30, price=99)
    second = await _service(client, headers, salon["id"], "Spa", 20, price=200)
    created = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": first["id"],
            "serviceIds": [first["id"], second["id"]],
            "staffUserId": stylist["id"],
            "source": "walk_in",
        },
    )
    assert created.status_code == 201, created.text
    live = await client.get(f"{API}/appointments/availability", headers=headers, params={"salonId": salon["id"]})
    active = live.json()["activeServices"]
    assert active
    assert active[0]["durationMinutes"] == 50
    assert "Cut" in active[0]["service"] and "Spa" in active[0]["service"]
    assert active[0]["price"] == 299
    card = next(row for row in live.json()["stylists"] if row["id"] == stylist["id"])
    started = datetime.fromisoformat(created.json()["startsAt"])
    ended = datetime.fromisoformat(card["endsAt"])
    assert card["status"] == "busy"
    assert (ended - started).total_seconds() == 50 * 60


async def test_catalogue_staff_shows_free_or_busy_without_customer_names(client):
    owner, salon, headers = await _desk(client, "catalogue-live@glow.in", "Catalogue Live")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "catalogue-live-staff@glow.in")
    service = await _service(client, headers, salon["id"], "Cut", 30)
    created = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={"salonId": salon["id"], "serviceId": service["id"], "staffUserId": stylist["id"], "source": "walk_in"},
    )
    assert created.status_code == 201, created.text
    listed = await client.get(
        f"{API}/public/catalogue/{salon['slug']}/staff",
        params={"salonId": salon["id"]},
    )
    assert listed.status_code == 200, listed.text
    card = next(row for row in listed.json() if row["userId"] == stylist["id"])
    assert card["status"] == "busy"
    assert card["endsAt"]
    assert "customer" not in card
    assert "Walk-in" not in listed.text
