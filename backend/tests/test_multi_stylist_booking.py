"""Multi-service visits can use a different stylist on each sequential line."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from tests.conftest import API, add_skill_to_salon_staff, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")
KOLKATA = ZoneInfo("Asia/Kolkata")


def _when(hour=14, minute=0, days=2) -> datetime:
    return (datetime.now(KOLKATA) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    headers = auth(owner["accessToken"])
    hours = await client.patch(
        f"{API}/salons/{salon['id']}",
        headers=headers,
        json={"opensAt": "09:00:00", "closesAt": "21:00:00"},
    )
    assert hours.status_code == 200, hours.text
    return owner, salon, headers


async def _staff(client, owner_token: str, salon_id: str, email: str) -> dict:
    invited = await invite_and_accept(client, owner_token, email=email, role="staff", salon_ids=[salon_id])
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


async def _split_skills(client, headers, salon_id, first, second, cut_id, wash_id):
    await grant_skills(client, headers, salon_id, first["id"], [cut_id])
    await grant_skills(client, headers, salon_id, second["id"], [wash_id])


async def test_sequential_lines_use_different_stylists(client):
    owner, salon, headers = await _desk(client, "multi-seq@example.com", "Multi Seq")
    cut_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-seq-cut@example.com")
    wash_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-seq-wash@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    wash = await _service(client, headers, salon["id"], "Wash", 15)
    await _split_skills(client, headers, salon["id"], cut_staff, wash_staff, cut["id"], wash["id"])
    guest = await _customer(client, headers, salon["id"], "Asha", "9000044001")
    starts = _when()

    blocked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "serviceIds": [cut["id"], wash["id"]],
            "staffUserId": cut_staff["id"],
            "startsAt": starts.isoformat(),
        },
    )
    assert blocked.status_code == 409, blocked.text

    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "startsAt": starts.isoformat(),
            "lines": [
                {"serviceId": cut["id"], "staffUserId": cut_staff["id"], "guestName": "Asha"},
                {"serviceId": wash["id"], "staffUserId": wash_staff["id"], "guestName": "Riya"},
            ],
        },
    )
    assert booked.status_code == 201, booked.text

    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _when(13).isoformat(), "end": _when(16).isoformat()},
    )
    assert listed.status_code == 200, listed.text
    rows = sorted(listed.json(), key=lambda row: row["startsAt"])
    assert len(rows) == 2
    assert rows[0]["staffUserId"] == cut_staff["id"]
    assert rows[1]["staffUserId"] == wash_staff["id"]
    first_end = datetime.fromisoformat(rows[0]["endsAt"])
    second_start = datetime.fromisoformat(rows[1]["startsAt"])
    assert second_start == first_end
    assert "Guest: Asha" in (rows[0].get("notes") or "")
    assert "Guest: Riya" in (rows[1].get("notes") or "")


async def test_same_stylist_slots_when_one_person_can_do_every_service(client):
    owner, salon, headers = await _desk(client, "multi-cover@example.com", "Multi Cover")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "multi-cover-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    wash = await _service(client, headers, salon["id"], "Wash", 15)
    day = _when().date().isoformat()

    slots = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": cut["id"], "alsoServiceId": wash["id"], "day": day},
    )
    assert slots.status_code == 200, slots.text
    open_row = next(row for row in slots.json() if row.get("bookable") and row["label"].startswith("2:00"))
    assert open_row["staffUserId"] == stylist["id"]
    assert not open_row.get("lines")

    guest = await _customer(client, headers, salon["id"], "Cover Guest", "9000044010")
    booked = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "serviceIds": [cut["id"], wash["id"]],
            "staffUserId": stylist["id"],
            "startsAt": _when().isoformat(),
        },
    )
    assert booked.status_code == 201, booked.text
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _when(13).isoformat(), "end": _when(16).isoformat()},
    )
    rows = listed.json()
    assert len(rows) == 2
    assert {row["staffUserId"] for row in rows} == {stylist["id"]}


async def test_chain_slots_open_when_no_one_stylist_can_do_every_service(client):
    owner, salon, headers = await _desk(client, "multi-slots@example.com", "Multi Slots")
    cut_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-slots-cut@example.com")
    wash_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-slots-wash@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    wash = await _service(client, headers, salon["id"], "Wash", 15)
    await _split_skills(client, headers, salon["id"], cut_staff, wash_staff, cut["id"], wash["id"])
    day = _when().date().isoformat()

    old = await client.get(
        f"{API}/appointments/slots",
        headers=headers,
        params={"salonId": salon["id"], "serviceId": cut["id"], "alsoServiceId": wash["id"], "day": day},
    )
    assert old.status_code == 200, old.text
    assert any(row.get("bookable") for row in old.json())
    open_row = next(row for row in old.json() if row.get("bookable") and row["label"].startswith("2:00"))
    assert len(open_row.get("lines") or []) == 2
    assert open_row["lines"][0]["staffUserId"] == cut_staff["id"]
    assert open_row["lines"][1]["staffUserId"] == wash_staff["id"]
    first_end = datetime.fromisoformat(open_row["lines"][0]["endsAt"])
    second_start = datetime.fromisoformat(open_row["lines"][1]["startsAt"])
    assert second_start == first_end


async def test_parallel_line_runs_together_only_with_different_free_stylists(client):
    owner, salon, headers = await _desk(client, "multi-par@example.com", "Multi Par")
    cut_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-par-cut@example.com")
    wash_staff = await _staff(client, owner["accessToken"], salon["id"], "multi-par-wash@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    wash = await _service(client, headers, salon["id"], "Wash", 30)
    await grant_skills(client, headers, salon["id"], cut_staff["id"], [cut["id"], wash["id"]])
    await grant_skills(client, headers, salon["id"], wash_staff["id"], [wash["id"]])
    guest = await _customer(client, headers, salon["id"], "Meera", "9000044002")
    starts = _when(15)

    parallel = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "startsAt": starts.isoformat(),
            "lines": [
                {"serviceId": cut["id"], "staffUserId": cut_staff["id"]},
                {"serviceId": wash["id"], "staffUserId": wash_staff["id"], "parallel": True},
            ],
        },
    )
    assert parallel.status_code == 201, parallel.text
    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _when(14).isoformat(), "end": _when(17).isoformat()},
    )
    rows = listed.json()
    assert len(rows) == 2
    assert rows[0]["startsAt"] == rows[1]["startsAt"]

    same_staff = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "customerId": guest["id"],
            "serviceId": cut["id"],
            "startsAt": _when(16).isoformat(),
            "lines": [
                {"serviceId": cut["id"], "staffUserId": cut_staff["id"]},
                {"serviceId": wash["id"], "staffUserId": cut_staff["id"], "parallel": True},
            ],
        },
    )
    assert same_staff.status_code == 201, same_staff.text
    later = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"], "start": _when(15, 50).isoformat(), "end": _when(18).isoformat()},
    )
    chain = sorted(
        [row for row in later.json() if datetime.fromisoformat(row["startsAt"]) >= _when(16)],
        key=lambda row: row["startsAt"],
    )
    assert len(chain) == 2
    assert datetime.fromisoformat(chain[1]["startsAt"]) == datetime.fromisoformat(chain[0]["endsAt"])


async def test_catalogue_chain_booking_keeps_one_stylist_path(client):
    owner, salon, headers = await _desk(client, "multi-cat@example.com", "Multi Cat")
    stylist = await _staff(client, owner["accessToken"], salon["id"], "multi-cat-stylist@example.com")
    cut = await _service(client, headers, salon["id"], "Cut", 30)
    wash = await _service(client, headers, salon["id"], "Wash", 15)
    starts = _when(11)

    booked = await client.post(
        f"{API}/public/catalogue/{salon['slug']}/appointments",
        json={
            "salonId": salon["id"],
            "serviceIds": [cut["id"], wash["id"]],
            "startsAt": starts.isoformat(),
            "staffUserId": stylist["id"],
            "customerName": "Catalogue Guest",
            "customerPhone": "9000044003",
        },
    )
    assert booked.status_code == 201, booked.text
    assert booked.json()["staffName"]

    other = await _staff(client, owner["accessToken"], salon["id"], "multi-cat-other@example.com")
    await grant_skills(client, headers, salon["id"], stylist["id"], [cut["id"]])
    await grant_skills(client, headers, salon["id"], other["id"], [wash["id"]])
    chained = await client.post(
        f"{API}/public/catalogue/{salon['slug']}/appointments",
        json={
            "salonId": salon["id"],
            "serviceIds": [cut["id"], wash["id"]],
            "startsAt": _when(12).isoformat(),
            "customerName": "Chain Guest",
            "customerPhone": "9000044004",
            "lines": [
                {"serviceId": cut["id"], "staffUserId": stylist["id"]},
                {"serviceId": wash["id"], "staffUserId": other["id"]},
            ],
        },
    )
    assert chained.status_code == 201, chained.text
    assert "," in chained.json()["staffName"]
