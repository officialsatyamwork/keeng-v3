"""Pro upgrade confirmation email template and delivery."""

from datetime import UTC, datetime

import pytest

from app.services import email as mailer
from app.services.email import desk_url, send_operations_upgraded
from app.services.email_templates import operations_upgraded_email, sender_contact_email
from tests.conftest import API, auth, register_owner


def test_operations_upgraded_template_is_premium_and_complete():
    subject, text, html = operations_upgraded_email(
        salon_name="Glow Salon",
        amount="₹4,999",
        starts_on=datetime(2026, 12, 20, tzinfo=UTC),
        expires_on=datetime(2027, 12, 20, tzinfo=UTC),
        plan_url="http://localhost:5173/SA-ABC/dashboard/plan",
        website_url="http://localhost:5173",
        preferences_url="mailto:hello@keeng.in?subject=Keeng%20notification%20preferences",
    )
    assert subject == "Your Salon Is Now On Pro"
    assert "Hello Glow Salon" in text
    assert "Your Keeng plan has been upgraded to Pro." in text
    assert "Operations, Inventory, and Business are now available" in text
    assert "Plan: Pro" in text
    assert "Amount: ₹4,999" in text
    assert "Open Plan: http://localhost:5173/SA-ABC/dashboard/plan" in text
    assert "Your Salon Is Now On Pro" in html
    assert "Hello Glow Salon" in html
    assert "Open Plan" in html
    assert 'href="http://localhost:5173/SA-ABC/dashboard/plan"' in html
    assert ">keeng</a>" in html
    assert "font-size:28px" in html
    assert "<img" not in html
    assert "cid:keeng-logo" not in html
    assert "keeng-logo.png" not in html
    assert sender_contact_email() in html
    assert sender_contact_email() in text
    assert "hello@keeng.in ·" not in html
    assert ">localhost:5173</a>" not in html
    assert "max-width:560px" in html
    assert "Active" in html


def test_operations_renewed_template_uses_renewal_copy():
    subject, text, html = operations_upgraded_email(
        salon_name="Glow Salon",
        amount="₹4,999",
        starts_on=datetime(2026, 12, 20, tzinfo=UTC),
        expires_on=datetime(2027, 12, 20, tzinfo=UTC),
        plan_url="http://localhost:5173/dashboard/plan",
        website_url="http://localhost:5173",
        preferences_url="mailto:hello@keeng.in?subject=Keeng%20notification%20preferences",
        renewed=True,
    )
    assert subject == "Your Pro Subscription Has Been Renewed"
    assert "Your Keeng Pro subscription has been renewed." in text
    assert "Renewed" in html


@pytest.mark.asyncio(loop_scope="session")
async def test_operations_upgraded_message_has_no_image_attachments():
    mailer.outbox.clear()
    sent = await send_operations_upgraded(
        "owner@glow.in",
        salon_name="Glow Salon",
        amount="₹4,999",
        starts_on=datetime(2026, 12, 20, tzinfo=UTC),
        expires_on=datetime(2027, 12, 20, tzinfo=UTC),
        hex_code="SA-7F205CF89CDF49D1",
    )
    assert sent is True
    msg = mailer.outbox[-1]
    html = msg.get_body(preferencelist=("html",)).get_content()
    text = mailer.plain_body(msg)
    plan = desk_url("/plan", "SA-7F205CF89CDF49D1")
    assert msg["Subject"] == "Your Salon Is Now On Pro"
    assert plan in text
    assert plan in html
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())


@pytest.mark.asyncio(loop_scope="session")
async def test_salon_upgrade_sends_premium_pro_email(client):
    owner = await register_owner(client, email="upgrade-mail@glow.in", phone="9000006767", grant_pro_plan=False)
    mailer.outbox.clear()
    upgraded = await client.post(f"{API}/subscription/upgrade", headers=auth(owner["accessToken"]))
    assert upgraded.status_code == 200, upgraded.text
    msg = next(item for item in mailer.outbox if item["To"].lower() == "upgrade-mail@glow.in")
    html = msg.get_body(preferencelist=("html",)).get_content()
    text = mailer.plain_body(msg)
    assert msg["Subject"] == "Your Salon Is Now On Pro"
    assert "Hello Glow Salon" in html
    assert "Open Plan" in html
    assert "/dashboard/plan" in html
    assert "Your Keeng plan has been upgraded to Pro." in text
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())
