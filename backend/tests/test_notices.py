from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app.db.session import get_sessionmaker
from app.services import email as mailer
from tests.conftest import API, PASSWORD, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


def _sent_to() -> list[str]:
    return [msg["To"].lower() for msg in mailer.outbox]


def _message_for(address: str):
    return next(msg for msg in reversed(mailer.outbox) if msg["To"].lower() == address.lower())


async def test_confirmation_reaches_every_role(client):
    owner = await register_owner(client, email="notice-owner@example.com", business="Notice Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    owner_token = owner["accessToken"]
    desk = await invite_and_accept(
        client, owner_token, email="notice-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    other = await invite_and_accept(
        client, owner_token, email="notice-staff@example.com", role="staff", salon_ids=[salon_id]
    )
    service = await client.post(
        f"{API}/services",
        headers=auth(desk["token"]),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 500},
    )
    assert service.status_code == 201, service.text
    await grant_skills(client, auth(desk["token"]), salon_id, desk["user"]["id"], [service.json()["id"]])
    customer = await client.post(
        f"{API}/auth/register/customer",
        json={
            "name": "Asha Rao",
            "email": "notice-customer@example.com",
            "phone": "9000007771",
            "password": PASSWORD,
            "dateOfBirth": "1994-06-15",
        },
    )
    assert customer.status_code == 201, customer.text
    customer_token = customer.json()["accessToken"]

    mailer.outbox.clear()
    booked = await client.post(
        f"{API}/appointments",
        headers=auth(customer_token),
        json={
            "salonId": salon_id,
            "serviceId": service.json()["id"],
            "startsAt": "2027-06-15T11:00:00+05:30",
            "staffUserId": desk["user"]["id"],
            "source": "online",
        },
    )
    assert booked.status_code == 201, booked.text
    sent = _sent_to()
    for address in (
        "notice-customer@example.com",
        "notice-owner@example.com",
        "notice-desk@example.com",
        "notice-staff@example.com",
    ):
        assert address in sent, sent
    confirmation = _message_for("notice-customer@example.com")
    assert confirmation["Subject"] == "Your appointment is confirmed"
    assert "Haircut" in mailer.plain_body(confirmation)
    confirmation_html = confirmation.get_body(preferencelist=("html",)).get_content()
    assert "Your Appointment Is Confirmed!" in confirmation_html
    assert "Hello Asha Rao," in confirmation_html
    assert "max-width:560px" in confirmation_html
    assert "View Appointment Details" in confirmation_html
    salon_copy = _message_for("notice-owner@example.com")
    assert salon_copy["Subject"].startswith("New booking:")
    salon_html = salon_copy.get_body(preferencelist=("html",)).get_content()
    assert "Asha Rao" in salon_html
    assert "max-width:560px" in salon_html

    async def titles(token: str) -> list[str]:
        found = await client.get(f"{API}/notifications", headers=auth(token))
        assert found.status_code == 200, found.text
        return [row["title"] for row in found.json()]

    assert "Booking confirmed" in await titles(customer_token)
    assert "Booking confirmed" in await titles(owner_token)
    assert "Booking confirmed" in await titles(desk["token"])
    assert "Booking confirmed" in await titles(other["token"])

    confirmed = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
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
    before = len(mailer.outbox)
    checked = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "checked_in"},
    )
    assert checked.status_code == 200, checked.text
    assert len(mailer.outbox) == before
    assert "Checked in" in await titles(customer_token)
    assert "Checked in" in await titles(other["token"])

    cancelled = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200, cancelled.text
    cancelled_mail = _message_for("notice-customer@example.com")
    assert cancelled_mail["Subject"] == "Your appointment was cancelled"
    cancelled_html = cancelled_mail.get_body(preferencelist=("html",)).get_content()
    assert "Your Appointment Was Cancelled" in cancelled_html
    assert "Cancelled" in cancelled_html
    assert "Booking cancelled" in await titles(owner_token)
    assert "Booking cancelled" in await titles(customer_token)

    prefs = await client.put(
        f"{API}/settings/notifications",
        headers=auth(owner_token),
        json={
            "appointmentReminders": True,
            "newBookings": False,
            "cancellations": True,
            "lowStock": True,
            "dailySummary": False,
            "weeklySummary": True,
        },
    )
    assert prefs.status_code == 200, prefs.text
    mailer.outbox.clear()
    desk_booking = await client.post(
        f"{API}/appointments",
        headers=auth(desk["token"]),
        json={
            "salonId": salon_id,
            "serviceId": service.json()["id"],
            "startsAt": "2027-06-16T15:00:00+05:30",
            "staffUserId": desk["user"]["id"],
            "customerName": "Walk In",
            "customerPhone": "9000007772",
            "customerEmail": "walkin@example.com",
        },
    )
    assert desk_booking.status_code == 201, desk_booking.text
    sent = _sent_to()
    assert sent == ["walkin@example.com"]
    assert "confirmed" in _message_for("walkin@example.com")["Subject"].lower()


async def test_confirm_sticks_once(client):
    """Confirm changes booked to confirmed, even if the stylist's shift no longer covers that time."""
    owner = await register_owner(client, email="confirm-owner@example.com", business="Confirm Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="confirm-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    service = await client.post(
        f"{API}/services",
        headers=auth(desk["token"]),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 500},
    )
    assert service.status_code == 201, service.text
    await grant_skills(client, auth(desk["token"]), salon_id, desk["user"]["id"], [service.json()["id"]])
    booked = await client.post(
        f"{API}/appointments",
        headers=auth(desk["token"]),
        json={
            "salonId": salon_id,
            "serviceId": service.json()["id"],
            "startsAt": "2027-06-15T11:00:00+05:30",
            "staffUserId": desk["user"]["id"],
            "customerName": "Nia Confirm",
            "customerPhone": "9000007781",
            "customerEmail": "confirm-customer@example.com",
        },
    )
    assert booked.status_code == 201, booked.text
    shifts = await client.put(
        f"{API}/staff/{desk['user']['id']}/shifts",
        headers=auth(desk["token"]),
        json={"salonId": salon_id, "shifts": [{"weekday": 0, "startTime": "10:00", "endTime": "12:00"}]},
    )
    assert shifts.status_code == 200, shifts.text
    mailer.outbox.clear()
    confirmed = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"
    assert _message_for("confirm-customer@example.com")["Subject"] == "Your appointment is confirmed"
    before = len(mailer.outbox)
    again = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "confirmed"},
    )
    assert again.status_code == 200, again.text
    assert again.json()["status"] == "confirmed"
    assert len(mailer.outbox) == before
