"""Operations expiry email template, links, and reminder dispatch."""

from datetime import UTC, datetime, timedelta

import pytest

from app.db.session import get_sessionmaker
from app.models import TenantSubscription
from app.services import email as mailer
from app.services.email import desk_url, send_operations_expired, send_operations_reminder
from app.services.email_templates import operations_expired_email, operations_reminder_email, sender_contact_email
from app.services.entitlements import ensure_defaults
from app.services.subscriptions import send_due_reminders
from tests.conftest import register_owner

def test_operations_expired_template_is_premium_and_complete():
    subject, text, html = operations_expired_email(
        salon_name="Glow Salon",
        trial_days=14,
        plan_label="14-day Operations trial",
        expired_on=datetime(2026, 12, 19, tzinfo=UTC),
        renew_url="http://localhost:5173/SA-ABC/dashboard/plan",
        website_url="http://localhost:5173",
        preferences_url="mailto:hello@keeng.in?subject=Keeng%20notification%20preferences",
    )
    assert subject == "Your Operations Access Has Expired"
    assert "Hello Glow Salon" in text
    assert "Your 14-day free trial or subscription has expired." in text
    assert "Catalogue remains completely free" in text
    assert "Renew Subscription: http://localhost:5173/SA-ABC/dashboard/plan" in text
    assert "Need help? Contact our support team" in text
    assert "Your Operations Access Has Expired" in html
    assert "Hello Glow Salon" in html
    assert "Renew Subscription" in html
    assert 'href="http://localhost:5173/SA-ABC/dashboard/plan"' in html
    assert ">keeng</a>" in html
    assert "font-size:28px" in html
    assert "<img" not in html
    assert "cid:keeng-logo" not in html
    assert "keeng-logo.png" not in html
    assert "Salon Management Platform" in html
    assert sender_contact_email() in html
    assert sender_contact_email() in text
    assert "hello@keeng.in ·" not in html
    assert ">localhost:5173</a>" not in html
    assert "Manage notification preferences" in html
    assert "©" in html
    assert "Glow Salon" in html
    assert "19 Dec 2026" in html
    assert "Operations locked" in html
    assert "font-size:32px" not in html
    assert "max-width:560px" in html


@pytest.mark.asyncio(loop_scope="session")
async def test_operations_expired_message_has_no_image_attachments():
    mailer.outbox.clear()
    sent = await send_operations_expired(
        "owner@glow.in",
        salon_name="Glow Salon",
        trial_days=14,
        plan_label="14-day Operations trial",
        expired_on=datetime(2026, 12, 19, tzinfo=UTC),
        hex_code="SA-2FE9C4FC8984DA7C",
    )
    assert sent is True
    msg = mailer.outbox[-1]
    html = msg.get_body(preferencelist=("html",)).get_content()
    text = mailer.plain_body(msg)
    plan = desk_url("/plan", "SA-2FE9C4FC8984DA7C")
    prefs = "mailto:hello@keeng.in?subject=Keeng%20notification%20preferences"
    assert plan.endswith("/SA-2FE9C4FC8984DA7C/dashboard/plan")
    assert plan in text
    assert plan in html
    assert prefs in html
    assert prefs in text
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())


@pytest.mark.asyncio(loop_scope="session")
async def test_expired_reminder_sends_premium_operations_email(client):
    owner = await register_owner(client, email="expire-mail@glow.in", phone="9000005656", grant_pro_plan=False)
    tenant_id = owner["user"]["tenant"]["id"]
    async with get_sessionmaker()() as db:
        await ensure_defaults(db)
        sub = await db.get(TenantSubscription, tenant_id)
        sub.trial_expires_at = datetime.now(UTC) - timedelta(days=1)
        sub.expires_at = sub.trial_expires_at
        sub.status = "expired"
        await db.commit()

    mailer.outbox.clear()
    async with get_sessionmaker()() as db:
        sent = await send_due_reminders(db)
        await db.commit()
    assert sent >= 1
    msg = next(item for item in mailer.outbox if item["To"].lower() == "expire-mail@glow.in")
    html = msg.get_body(preferencelist=("html",)).get_content()
    text = mailer.plain_body(msg)
    assert msg["Subject"] == "Your Operations Access Has Expired"
    assert "Hello Glow Salon" in html
    assert "Renew Subscription" in html
    assert "/dashboard/plan" in html
    assert "Catalogue remains completely free" in text
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())


def test_operations_reminder_templates_match_premium_layout():
    for days_left, subject in (
        (7, "Your Operations trial expires in 7 days"),
        (3, "Your Operations trial expires in 3 days"),
        (1, "Your Operations trial expires in 1 day"),
        (0, "Your Operations trial expires today"),
    ):
        got, text, html = operations_reminder_email(
            salon_name="Glow Salon",
            days_left=days_left,
            trial_days=14,
            plan_label="14-day Operations trial",
            expires_on=datetime(2026, 12, 27, tzinfo=UTC),
            paid=False,
            renew_url="http://localhost:5173/SA-ABC/dashboard/plan",
            website_url="http://localhost:5173",
            preferences_url="mailto:hello@keeng.in?subject=Keeng%20notification%20preferences",
        )
        assert got == subject
        assert "Hello Glow Salon" in html
        assert "Renew Subscription" in html
        assert ">keeng</a>" in html
        assert "<img" not in html
        assert "cid:keeng-logo" not in html
        assert "keeng-logo.png" not in html
        assert "Salon Management Platform" in html
        assert sender_contact_email() in html
        assert "hello@keeng.in ·" not in html
        assert ">localhost:5173</a>" not in html
        assert "Manage notification preferences" in html
        assert "Catalogue remains completely free" in text
        assert "max-width:560px" in html


@pytest.mark.asyncio(loop_scope="session")
async def test_operations_reminder_message_has_no_image_attachments():
    mailer.outbox.clear()
    sent = await send_operations_reminder(
        "owner@glow.in",
        salon_name="Glow Salon",
        days_left=7,
        trial_days=14,
        plan_label="14-day Operations trial",
        expires_on=datetime(2026, 12, 27, tzinfo=UTC),
        paid=False,
        hex_code="SA-2FE9C4FC8984DA7C",
    )
    assert sent is True
    msg = mailer.outbox[-1]
    html = msg.get_body(preferencelist=("html",)).get_content()
    assert msg["Subject"] == "Your Operations trial expires in 7 days"
    assert desk_url("/plan", "SA-2FE9C4FC8984DA7C") in html
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())


@pytest.mark.asyncio(loop_scope="session")
async def test_upcoming_reminder_sends_premium_operations_email(client):
    owner = await register_owner(client, email="remind-mail@glow.in", phone="9000005757", grant_pro_plan=False)
    tenant_id = owner["user"]["tenant"]["id"]
    async with get_sessionmaker()() as db:
        await ensure_defaults(db)
        sub = await db.get(TenantSubscription, tenant_id)
        sub.trial_expires_at = datetime.now(UTC) + timedelta(days=7)
        sub.expires_at = sub.trial_expires_at
        sub.status = "trial"
        await db.commit()

    mailer.outbox.clear()
    async with get_sessionmaker()() as db:
        sent = await send_due_reminders(db)
        await db.commit()
    assert sent >= 1
    msg = next(item for item in mailer.outbox if item["To"].lower() == "remind-mail@glow.in")
    html = msg.get_body(preferencelist=("html",)).get_content()
    assert msg["Subject"] == "Your Operations trial expires in 7 days"
    assert "Hello Glow Salon" in html
    assert "Renew Subscription" in html
    assert ">keeng</a>" in html
    assert "<img" not in html
    assert "7 days remaining" in html
    assert not any(part.get_content_maintype() == "image" for part in msg.walk())


def test_public_website_uses_hosted_logo_without_attaching_it():
    _, _, html = operations_expired_email(
        salon_name="Glow Salon",
        trial_days=14,
        plan_label="14-day Operations trial",
        expired_on=datetime(2026, 12, 19, tzinfo=UTC),
        renew_url="https://manage.keeng.app/SA-ABC/dashboard/plan",
        website_url="https://manage.keeng.app",
        preferences_url="mailto:hello@keeng.in?subject=Keeng%20notification%20preferences",
    )
    assert 'src="https://manage.keeng.app/keeng-logo.png"' in html
    assert "cid:keeng-logo" not in html
