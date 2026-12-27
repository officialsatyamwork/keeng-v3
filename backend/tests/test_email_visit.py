"""Visit completed email template and billed-visit delivery."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text as sql_text

from app.db.session import get_sessionmaker
from app.services import email as mailer
from app.services.email import public_frontend_url
from app.services.email_templates import appointment_notice_email, payment_received_email, sender_contact_email, visit_completed_email
from tests.conftest import API, auth, grant_skills, invite_and_accept, register_owner


def test_visit_completed_template_is_premium_and_dynamic():
    subject, text, html = visit_completed_email(
        customer_name="Asha Rao",
        salon_name="Glow Salon",
        service_name="Haircut",
        appointment_date="20 Dec 2026",
        appointment_time="11:00 AM IST",
        stylist_name="Geeta",
        website_url="http://localhost:5173",
        details_url="http://localhost:5173/dashboard",
    )
    assert subject == "Your Salon Visit Is Complete!"
    assert "Hello Asha Rao," in text
    assert "Thank you for visiting Glow Salon" in text
    assert "Customer: Asha Rao" in text
    assert "Service: Haircut" in text
    assert "Salon: Glow Salon" in text
    assert "Date: 20 Dec 2026" in text
    assert "Time: 11:00 AM IST" in text
    assert "Stylist: Geeta" in text
    assert "Your Salon Visit Is Complete!" in html
    assert "Hello Asha Rao," in html
    assert "Thank you for visiting Glow Salon" in html
    assert "Asha Rao" in html
    assert "Haircut" in html
    assert "Glow Salon" in html
    assert "20 Dec 2026" in html
    assert "11:00 AM IST" in html
    assert "Geeta" in html
    assert "Completed" in html
    assert "&#10003;" in html
    assert "View Appointment Details" in html
    assert 'href="http://localhost:5173/dashboard"' in html
    assert "Thank you for choosing Glow Salon" in html
    assert "Salon Management Platform" in html
    assert sender_contact_email() in html
    assert "You are receiving this because of activity on your Keeng account." in html
    assert "©" in html
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert "cid:" not in html
    assert "max-width:560px" in html
    assert "Visit complete" in html


def test_visit_completed_team_copy_keeps_details():
    subject, text, html = visit_completed_email(
        customer_name="Asha Rao",
        salon_name="Glow Salon",
        service_name="Haircut",
        appointment_date="20 Dec 2026",
        appointment_time="11:00 AM IST",
        stylist_name="Geeta",
        website_url="http://localhost:5173",
        for_team=True,
    )
    assert subject == "Visit completed: Haircut at Glow Salon"
    assert "Asha Rao completed a visit at Glow Salon." in text
    assert "Asha Rao" in html
    assert "Haircut" in html
    assert "View Appointment Details" not in html


@pytest.mark.asyncio(loop_scope="session")
async def test_billed_visit_sends_premium_completion_email(client):
    owner = await register_owner(client, email="visit-owner@example.com", business="Visit Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="visit-desk@example.com", role="employee", salon_ids=[salon_id]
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
            "customerName": "Asha Rao",
            "customerPhone": "9000007791",
            "customerEmail": "visit-customer@example.com",
        },
    )
    assert booked.status_code == 201, booked.text
    mailer.outbox.clear()
    confirmed = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "confirmed"},
    )
    assert confirmed.status_code == 200, confirmed.text
    start = datetime.now(UTC) + timedelta(minutes=10)
    async with get_sessionmaker()() as db:
        await db.execute(
            sql_text("UPDATE appointments SET starts_at = :start, ends_at = :end WHERE id = :id"),
            {"start": start, "end": start + timedelta(minutes=30), "id": booked.json()["id"]},
        )
        await db.commit()
    mailer.outbox.clear()
    done = await client.patch(
        f"{API}/appointments/{booked.json()['id']}",
        headers=auth(desk["token"]),
        json={"status": "completed"},
    )
    assert done.status_code == 200, done.text
    customer_mail = next(msg for msg in mailer.outbox if msg["To"].lower() == "visit-customer@example.com")
    html = customer_mail.get_body(preferencelist=("html",)).get_content()
    text = mailer.plain_body(customer_mail)
    assert customer_mail["Subject"] == "Your Salon Visit Is Complete!"
    assert "Hello Asha Rao," in html
    assert "Visit Salon" in html
    assert "Haircut" in html
    assert datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%d %b %Y") in html
    assert "Completed" in html
    assert "View Appointment Details" in html
    assert f"{public_frontend_url()}/dashboard" in html
    assert "Thank you for visiting Visit Salon" in text
    assert not any(part.get_content_maintype() == "image" for part in customer_mail.walk())
    team_mail = next(msg for msg in mailer.outbox if msg["To"].lower() == "visit-owner@example.com")
    assert team_mail["Subject"] == "Visit completed: Haircut at Visit Salon"
    team_html = team_mail.get_body(preferencelist=("html",)).get_content()
    assert "Asha Rao" in team_html
    assert "Completed" in team_html


def test_booking_and_payment_emails_use_visit_layout():
    subject, text, html = appointment_notice_email(
        event="booked",
        customer_name="Asha Rao",
        salon_name="Glow Salon",
        service_name="Haircut",
        appointment_date="20 Dec 2026",
        appointment_time="11:00 AM IST",
        stylist_name="Geeta",
        website_url="http://localhost:5173",
        details_url="http://localhost:5173/dashboard",
    )
    assert subject == "Your appointment is confirmed"
    assert "Hello Asha Rao," in html
    assert "Your Appointment Is Confirmed!" in html
    assert "Haircut" in html
    assert "Confirmed" in html
    assert "View Appointment Details" in html
    assert "max-width:560px" in html
    assert "<img" not in html
    assert "Haircut" in text

    paid_subject, paid_text, paid_html = payment_received_email(
        customer_name="Asha Rao",
        salon_name="Glow Salon",
        amount="₹500.00",
        bill_number="INV-1001",
        website_url="http://localhost:5173",
        details_url="http://localhost:5173/dashboard",
    )
    assert paid_subject == "Payment received at Glow Salon"
    assert "Payment Received" in paid_html
    assert "INV-1001" in paid_html
    assert "₹500.00" in paid_text
    assert "Paid" in paid_html
