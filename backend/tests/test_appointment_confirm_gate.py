"""Bookings must be confirmed before check-in, and missed visits become no-shows."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from app.db.session import get_sessionmaker
from tests.conftest import API, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

KOLKATA = ZoneInfo("Asia/Kolkata")


def _slot(hour=12, minute=0, days=2) -> str:
    when = (datetime.now(KOLKATA) + timedelta(days=days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )
    return when.isoformat()


async def _desk(client, email: str, business: str):
    owner = await register_owner(client, email=email, business=business)
    salon = owner["user"]["salons"][0]
    token = owner["accessToken"]
    staff = await invite_and_accept(
        client, token, email=email.replace("@", "-staff@"), role="staff", salon_ids=[salon["id"]]
    )
    service = await client.post(
        f"{API}/services",
        headers={"Authorization": f"Bearer {token}"},
        json={"salonId": salon["id"], "name": "Cut", "durationMinutes": 30, "price": 400},
    )
    assert service.status_code == 201, service.text
    await grant_skills(
        client, {"Authorization": f"Bearer {token}"}, salon["id"], staff["user"]["id"], [service.json()["id"]]
    )
    booked = await client.post(
        f"{API}/appointments",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "salonId": salon["id"],
            "serviceId": service.json()["id"],
            "staffUserId": staff["user"]["id"],
            "startsAt": _slot(),
            "customerName": "Asha Rao",
            "customerPhone": "9000012301",
        },
    )
    assert booked.status_code == 201, booked.text
    return owner, salon, {"Authorization": f"Bearer {token}"}, booked.json()


async def test_booked_visit_cannot_skip_confirm(client):
    _owner, _salon, headers, booked = await _desk(client, "gate-skip@example.com", "Gate Skip")
    blocked = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "checked_in"},
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "bad_status"

    confirmed = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"

    early = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "checked_in"},
    )
    assert early.status_code == 409, early.text
    assert early.json()["error"]["code"] == "too_early"

    start = datetime.now(UTC) + timedelta(minutes=10)
    async with get_sessionmaker()() as db:
        await db.execute(
            text("UPDATE appointments SET starts_at = :start, ends_at = :end WHERE id = :id"),
            {"start": start, "end": start + timedelta(minutes=30), "id": booked["id"]},
        )
        await db.commit()

    checked = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "checked_in"},
    )
    assert checked.status_code == 200, checked.text
    assert checked.json()["status"] == "checked_in"


async def test_missed_confirmed_visit_becomes_no_show(client):
    _owner, salon, headers, booked = await _desk(client, "gate-miss@example.com", "Gate Miss")
    confirmed = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text

    past_start = datetime.now(UTC) - timedelta(hours=2)
    past_end = past_start + timedelta(minutes=30)
    async with get_sessionmaker()() as db:
        await db.execute(
            text("UPDATE appointments SET starts_at = :start, ends_at = :end WHERE id = :id"),
            {"start": past_start, "end": past_end, "id": booked["id"]},
        )
        await db.commit()

    listed = await client.get(
        f"{API}/appointments",
        headers=headers,
        params={"salonId": salon["id"]},
    )
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json() if item["id"] == booked["id"])
    assert row["status"] == "no_show"

    blocked = await client.patch(
        f"{API}/appointments/{booked['id']}",
        headers=headers,
        json={"status": "checked_in"},
    )
    assert blocked.status_code == 409, blocked.text
