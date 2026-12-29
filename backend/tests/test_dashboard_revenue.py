"""Dashboard revenue cards show membership, package, wallet, and bonus uses."""

import uuid
from datetime import UTC, datetime

import pytest

from app.db.session import get_sessionmaker
from app.models import Invoice, InvoiceStatus, Salon
from tests.conftest import API, auth, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_revenue_card_lists_membership_package_wallet_and_bonus(client):
    owner = await register_owner(client, email="rev-owner@glow.in", business="Revenue Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    created = await client.post(
        f"{API}/customers",
        headers=auth(token),
        json={"salonId": salon_id, "fullName": "Meera Shah", "phone": "9000000888"},
    )
    assert created.status_code == 201, created.text

    async with get_sessionmaker()() as db:
        salon = await db.get(Salon, uuid.UUID(salon_id))
        db.add(
            Invoice(
                tenant_id=salon.tenant_id,
                salon_id=salon.id,
                customer_id=uuid.UUID(created.json()["id"]),
                number="INV-REV1",
                status=InvoiceStatus.paid,
                pay_method="cash",
                subtotal=100,
                discount=0,
                gst=0,
                total=100,
                paid_at=datetime.now(UTC),
                settlement={
                    "gross": 100,
                    "package": 20,
                    "membershipDiscount": 10,
                    "bonus": 5,
                    "points": 0,
                    "pointsCount": 0,
                    "realWallet": 15,
                    "tender": 50,
                    "earnedPoints": 0,
                },
            )
        )
        await db.commit()

    dash = (await client.get(f"{API}/dashboard?salonId={salon_id}", headers=auth(token))).json()
    card = next(row for row in dash["cards"] if row["key"] == "revenue_today")
    assert card["value"] == 100
    assert card["value"] == dash["moneyToday"]["billValue"]
    assert card["membership"] == 10
    assert card["package"] == 20
    assert card["wallet"] == 15
    assert card["bonus"] == 5
    month = next(row for row in dash["cards"] if row["key"] == "revenue_month")
    assert month["value"] == 100
    assert month["membership"] == 10
    assert month["package"] == 20
    assert month["wallet"] == 15
    money = dash["moneyToday"]
    assert money["billValue"] == 100
    assert money["cash"] == 50
    assert money["bank"] == 0
    assert money["wallet"] == 20
    assert money["packageMembership"] == 30
    assert money["accounted"] == 100
    assert money["received"] == 50
    assert money["unexplained"] == 0


async def test_wallet_top_up_counts_as_money_received_not_bill_value(client):
    owner = await register_owner(client, email="topup-owner@glow.in", business="Topup Salon")
    token = owner["accessToken"]
    salon_id = owner["user"]["salons"][0]["id"]
    created = await client.post(
        f"{API}/customers",
        headers=auth(token),
        json={"salonId": salon_id, "fullName": "Kiran Das", "phone": "9000000777"},
    )
    assert created.status_code == 201, created.text
    topped = await client.post(
        f"{API}/customers/{created.json()['id']}/wallet",
        headers=auth(token),
        json={"amount": 200, "bonusPercent": 10, "payMethod": "upi"},
    )
    assert topped.status_code == 200, topped.text
    dash = (await client.get(f"{API}/dashboard?salonId={salon_id}", headers=auth(token))).json()
    money = dash["moneyToday"]
    card = next(row for row in dash["cards"] if row["key"] == "revenue_today")
    assert card["value"] == 0
    assert money["billValue"] == 0
    assert money["received"] == 200
    assert money["walletTopUpBank"] == 200
    assert money["walletTopUpCash"] == 0
