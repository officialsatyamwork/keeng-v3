"""Removed appointments stay in a recycle bin until undo or permanent delete."""

import pytest

from tests.conftest import API, grant_skills, invite_and_accept, register_owner
from tests.test_appointment_confirm_gate import _slot

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _desk(client):
    owner = await register_owner(client, email="bin-owner@example.com", business="Bin Salon")
    salon = owner["user"]["salons"][0]
    token = owner["accessToken"]
    staff = await invite_and_accept(
        client, token, email="bin-staff@example.com", role="staff", salon_ids=[salon["id"]]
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
            "customerPhone": "9000012401",
        },
    )
    assert booked.status_code == 201, booked.text
    return salon, {"Authorization": f"Bearer {token}"}, booked.json(), service.json(), staff["user"]["id"]


async def test_removed_booking_can_be_restored_or_deleted(client):
    salon, headers, booked, service, staff_id = await _desk(client)
    gone = await client.delete(f"{API}/appointments/{booked['id']}", headers=headers)
    assert gone.status_code == 204, gone.text

    listed = await client.get(f"{API}/appointments", headers=headers, params={"salonId": salon["id"]})
    assert listed.status_code == 200, listed.text
    assert all(row["id"] != booked["id"] for row in listed.json())

    bin_rows = await client.get(
        f"{API}/appointments", headers=headers, params={"salonId": salon["id"], "removed": "true"}
    )
    assert bin_rows.status_code == 200, bin_rows.text
    assert any(row["id"] == booked["id"] and row["removedAt"] for row in bin_rows.json())

    blocked = await client.delete(
        f"{API}/appointments/{booked['id']}", headers=headers, params={"permanent": "true"}
    )
    # Already in the bin, so permanent delete is allowed. Recreate the flow with restore first.
    assert blocked.status_code == 204, blocked.text

    booked_again = await client.post(
        f"{API}/appointments",
        headers=headers,
        json={
            "salonId": salon["id"],
            "serviceId": service["id"],
            "staffUserId": staff_id,
            "startsAt": _slot(hour=14),
            "customerName": "Asha Rao",
            "customerPhone": "9000012401",
        },
    )
    assert booked_again.status_code == 201, booked_again.text
    again = booked_again.json()
    assert (await client.delete(f"{API}/appointments/{again['id']}", headers=headers)).status_code == 204

    restored = await client.post(f"{API}/appointments/{again['id']}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    assert restored.json()["removedAt"] is None

    listed_again = await client.get(f"{API}/appointments", headers=headers, params={"salonId": salon["id"]})
    assert any(row["id"] == again["id"] for row in listed_again.json())

    early = await client.delete(
        f"{API}/appointments/{again['id']}", headers=headers, params={"permanent": "true"}
    )
    assert early.status_code == 409, early.text
    assert early.json()["error"]["code"] == "not_removed"
