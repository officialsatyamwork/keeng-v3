"""Subscription management, trial activation, expiry, and reminders."""

from datetime import UTC, datetime, timedelta

import pytest

from app.db.session import get_sessionmaker
from app.models import SubscriptionReminder, TenantSubscription
from app.services.entitlements import ensure_defaults
from app.services.subscriptions import send_due_reminders
from tests.conftest import API, auth, invite_and_accept, register_owner
from tests.test_plans import _master

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_subscription_is_tenant_scoped_and_catalogue_stays_free(client):
    owner = await register_owner(client, email="sub-owner@glow.in", phone="9000007777", grant_pro_plan=False)
    token = owner["accessToken"]
    mine = await client.get(f"{API}/subscription", headers=auth(token))
    assert mine.status_code == 200, mine.text
    body = mine.json()
    assert body["catalogueLifetime"] is True
    assert body["trialActive"] is True
    assert body["remainingDays"] is not None

    other = await register_owner(client, email="other-owner@glow.in", phone="9000007778", grant_pro_plan=False)
    other_sub = await client.get(f"{API}/subscription", headers=auth(other["accessToken"]))
    assert other_sub.status_code == 200
    assert other_sub.json()["businessName"] != body["businessName"] or other["user"]["tenant"]["id"] != owner["user"]["tenant"]["id"]

    listed = await client.get(f"{API}/platform/subscriptions", headers=auth(token))
    assert listed.status_code == 403


async def test_platform_admin_manages_subscription_lifecycle(client):
    salon = await register_owner(client, email="life-salon@glow.in", phone="9000008888", grant_pro_plan=False)
    master = await _master(client)
    tenant_id = salon["user"]["tenant"]["id"]
    headers = auth(master["accessToken"])

    listed = await client.get(f"{API}/platform/subscriptions", headers=headers)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json()["items"] if item["tenantId"] == tenant_id)
    assert row["kind"] == "trial"
    assert listed.json()["analytics"]["trials"] >= 1

    upgraded = await client.post(f"{API}/platform/subscriptions/{tenant_id}/upgrade", headers=headers)
    assert upgraded.status_code == 200, upgraded.text
    assert upgraded.json()["status"] == "active"
    assert upgraded.json()["paymentStatus"] == "paid"

    payments = await client.get(f"{API}/platform/subscriptions/payments", headers=headers, params={"tenantId": tenant_id})
    assert payments.status_code == 200
    assert any(item["kind"] == "upgrade" for item in payments.json())

    renewed = await client.post(f"{API}/platform/subscriptions/{tenant_id}/renew", headers=headers)
    assert renewed.status_code == 200
    assert renewed.json()["status"] == "active"

    suspended = await client.post(f"{API}/platform/subscriptions/{tenant_id}/suspend", headers=headers)
    assert suspended.status_code == 200
    assert suspended.json()["status"] == "suspended"
    locked = await client.get(
        f"{API}/appointments",
        params={"salonId": salon["user"]["salons"][0]["id"]},
        headers=auth(salon["accessToken"]),
    )
    assert locked.status_code == 403
    catalogue = await client.get(
        f"{API}/services",
        params={"salonId": salon["user"]["salons"][0]["id"]},
        headers=auth(salon["accessToken"]),
    )
    assert catalogue.status_code == 200

    activated = await client.post(f"{API}/platform/subscriptions/{tenant_id}/activate", headers=headers)
    assert activated.status_code == 200
    assert activated.json()["status"] == "active"

    cancelled = await client.post(f"{API}/platform/subscriptions/{tenant_id}/cancel", headers=headers)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"


async def test_reminders_are_not_duplicated(client):
    owner = await register_owner(client, email="remind-salon@glow.in", phone="9000009999", grant_pro_plan=False)
    tenant_id = owner["user"]["tenant"]["id"]
    async with get_sessionmaker()() as db:
        await ensure_defaults(db)
        sub = await db.get(TenantSubscription, tenant_id)
        sub.trial_expires_at = datetime.now(UTC) + timedelta(days=3)
        sub.expires_at = sub.trial_expires_at
        sub.status = "trial"
        await db.commit()

    async with get_sessionmaker()() as db:
        first = await send_due_reminders(db)
        await db.commit()
    async with get_sessionmaker()() as db:
        second = await send_due_reminders(db)
        rows = (await db.scalars(select_reminders(tenant_id))).all()
        await db.commit()
    assert first >= 1
    assert second == 0
    assert len(rows) == 1
    assert rows[0].offset_days == 3

    async with get_sessionmaker()() as db:
        sub = await db.get(TenantSubscription, tenant_id)
        sub.trial_expires_at = datetime.now(UTC)
        sub.expires_at = sub.trial_expires_at
        sub.status = "trial"
        await db.commit()
    async with get_sessionmaker()() as db:
        today = await send_due_reminders(db)
        rows = (await db.scalars(select_reminders(tenant_id))).all()
        await db.commit()
    assert today >= 1
    assert any(row.offset_days == 0 for row in rows)


def select_reminders(tenant_id):
    from sqlalchemy import select

    return select(SubscriptionReminder).where(SubscriptionReminder.tenant_id == tenant_id)


async def test_super_admin_can_upgrade_own_plan(client):
    owner = await register_owner(client, email="upgrade-salon@glow.in", phone="9000003434", grant_pro_plan=False)
    token = owner["accessToken"]
    upgraded = await client.post(f"{API}/subscription/upgrade", headers=auth(token))
    assert upgraded.status_code == 200, upgraded.text
    body = upgraded.json()
    assert body["status"] == "active"
    assert body["prepaid"] is True
    reports = await client.get(
        f"{API}/reports",
        params={"salonId": owner["user"]["salons"][0]["id"]},
        headers=auth(token),
    )
    assert reports.status_code == 200, reports.text
    salon_id = owner["user"]["salons"][0]["id"]
    sa = await invite_and_accept(
        client,
        token,
        email="upgrade-sa@glow.in",
        role="super_admin",
        salon_ids=[salon_id],
    )
    inventory = await client.get(
        f"{API}/products",
        params={"salonId": salon_id},
        headers=auth(sa["token"]),
    )
    assert inventory.status_code == 200, inventory.text
    again = await client.post(f"{API}/subscription/upgrade", headers=auth(token))
    assert again.status_code == 400

    other = await register_owner(client, email="upgrade-other@glow.in", phone="9000003535", grant_pro_plan=False)
    other_view = await client.get(f"{API}/subscription", headers=auth(other["accessToken"]))
    assert other_view.json()["status"] == "trial"

    master = await _master(client)
    blocked = await client.post(f"{API}/subscription/upgrade", headers=auth(master["accessToken"]))
    assert blocked.status_code == 403


async def test_expired_paid_subscription_locks_operations(client):
    owner = await register_owner(client, email="paid-expire@glow.in", phone="9000001212", grant_pro_plan=False)
    master = await _master(client)
    tenant_id = owner["user"]["tenant"]["id"]
    await client.post(f"{API}/platform/subscriptions/{tenant_id}/activate", headers=auth(master["accessToken"]))
    async with get_sessionmaker()() as db:
        sub = await db.get(TenantSubscription, tenant_id)
        sub.expires_at = datetime.now(UTC) - timedelta(days=1)
        await db.commit()
    locked = await client.get(
        f"{API}/appointments",
        params={"salonId": owner["user"]["salons"][0]["id"]},
        headers=auth(owner["accessToken"]),
    )
    assert locked.status_code == 403
    catalogue = await client.get(
        f"{API}/services",
        params={"salonId": owner["user"]["salons"][0]["id"]},
        headers=auth(owner["accessToken"]),
    )
    assert catalogue.status_code == 200
    inventory = await client.get(
        f"{API}/products",
        params={"salonId": owner["user"]["salons"][0]["id"]},
        headers=auth(owner["accessToken"]),
    )
    assert inventory.status_code == 403


async def test_downgrade_during_trial_keeps_appointments_open(client):
    owner = await register_owner(client, email="downgrade-trial@glow.in", phone="9000001313", grant_pro_plan=False)
    master = await _master(client)
    tenant_id = owner["user"]["tenant"]["id"]
    salon_id = owner["user"]["salons"][0]["id"]
    upgraded = await client.post(
        f"{API}/platform/subscriptions/{tenant_id}/upgrade",
        headers=auth(master["accessToken"]),
    )
    assert upgraded.status_code == 200, upgraded.text
    downgraded = await client.post(
        f"{API}/platform/subscriptions/{tenant_id}/downgrade",
        headers=auth(master["accessToken"]),
    )
    assert downgraded.status_code == 200, downgraded.text
    assert downgraded.json()["status"] == "trial"
    opened = await client.get(
        f"{API}/appointments",
        params={"salonId": salon_id},
        headers=auth(owner["accessToken"]),
    )
    assert opened.status_code == 200, opened.text
    me = (await client.get(f"{API}/auth/me", headers=auth(owner["accessToken"]))).json()
    assert me["featureAccess"]["appointments"]["allowed"] is True
    assert me["subscription"]["status"] == "trial"
    assert me["subscription"]["expiresAt"] == me["subscription"]["trialExpiresAt"]


async def test_platform_subscription_list_shows_main_super_admin_only(client):
    owner = await register_owner(client, email="split-owner@glow.in", phone="9000004545", grant_pro_plan=True)
    salon_id = owner["user"]["salons"][0]["id"]
    await invite_and_accept(
        client, owner["accessToken"], email="split-sa-one@glow.in", role="super_admin", salon_ids=[salon_id],
    )
    extra = await client.post(
        f"{API}/salons",
        headers=auth(owner["accessToken"]),
        json={"name": "Glow Extra", "city": "Mumbai", "address": "1 Test Street", "phone": "9000004546"},
    )
    assert extra.status_code == 201, extra.text
    await invite_and_accept(
        client, owner["accessToken"], email="split-sa-two@glow.in", role="super_admin", salon_ids=[extra.json()["id"]],
    )
    master = await _master(client)
    listed = await client.get(f"{API}/platform/subscriptions", headers=auth(master["accessToken"]))
    assert listed.status_code == 200, listed.text
    tenant_id = owner["user"]["tenant"]["id"]
    rows = [item for item in listed.json()["items"] if item["tenantId"] == tenant_id]
    assert len(rows) == 1
    row = rows[0]
    assert row.get("rowKey")
    assert "," not in (row.get("superAdminName") or "")
    assert "," not in (row.get("superAdminEmail") or "")
    assert row.get("superAdminEmail") == "split-sa-one@glow.in"
    assert row.get("salonName")
    assert len(row.get("superAdmins") or []) == 1
