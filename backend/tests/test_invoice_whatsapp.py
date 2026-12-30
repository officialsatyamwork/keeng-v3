"""WhatsApp invoice PDF send, retry, and resend. Uses salon_test only."""

import pytest

from tests.conftest import API, auth, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _paid_bill(client, email: str, business: str, *, pay_now: bool = True):
    owner = await register_owner(client, email=email, business=business)
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email=f"desk-{email}", role="employee", salon_ids=[salon_id]
    )
    token = desk["token"]
    service = await client.post(
        f"{API}/services",
        headers=auth(token),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 500},
    )
    assert service.status_code == 201, service.text
    bill = await client.post(
        f"{API}/invoices",
        headers=auth(token),
        json={
            "salonId": salon_id,
            "customerName": "Meera Shah",
            "customerPhone": "9001110199",
            "payNow": pay_now,
            "payMethod": "upi" if pay_now else None,
            "staffUserId": desk["user"]["id"],
            "lines": [{"kind": "service", "refId": service.json()["id"], "qty": 1}],
        },
    )
    assert bill.status_code == 201, bill.text
    return owner, token, salon_id, bill.json()


def _fake_sandesh(monkeypatch, sent: dict):
    class FakeResponse:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload
            self.content = b"{}"

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None, headers=None):
            sent["url"] = url
            sent["json"] = json
            sent["count"] = sent.get("count", 0) + 1
            if sent.get("fail"):
                return FakeResponse(500, {"msg": "temporary outage"})
            return FakeResponse(200, {"msg": "Message Sent Successfully!", "messageId": "wamid-invoice-1"})

    from app.core.config import Settings
    from app.services import invoice_whatsapp as iw

    monkeypatch.setattr(iw.httpx, "AsyncClient", FakeClient)
    monkeypatch.setattr(
        iw,
        "get_settings",
        lambda: Settings(
            jwt_secret="production-secret-key-must-be-32-chars-min",
            sandesh_api_key="test-sandesh-key",
            sandesh_invoice_campaign="payment_invoice",
        ),
    )


async def test_whatsapp_invoice_waits_for_payment(client):
    _owner, token, _salon_id, bill = await _paid_bill(
        client, "invoice-unpaid@example.com", "Unpaid Invoice Salon", pay_now=False
    )
    blocked = await client.post(f"{API}/invoices/{bill['id']}/whatsapp", headers=auth(token), json={})
    assert blocked.status_code == 409, blocked.text
    listed = await client.get(f"{API}/invoices?salonId={bill['salonId']}", headers=auth(token))
    saved = next(row for row in listed.json() if row["id"] == bill["id"])
    assert saved["status"] == "unpaid"
    assert saved["total"] == bill["total"]
    assert saved["whatsappStatus"] is None


async def test_whatsapp_invoice_sends_after_payment_with_real_pdf(client, monkeypatch):
    _owner, token, salon_id, bill = await _paid_bill(
        client, "invoice-pay-send@example.com", "Invoice Pay Salon", pay_now=False
    )
    sent = {}
    _fake_sandesh(monkeypatch, sent)
    paid = await client.post(
        f"{API}/invoices/{bill['id']}/pay",
        headers=auth(token),
        json={"payMethod": "upi"},
    )
    assert paid.status_code == 200, paid.text
    assert paid.json()["status"] == "paid"
    assert paid.json()["whatsappStatus"] == "sent"
    assert paid.json()["whatsappMessageId"] == "wamid-invoice-1"
    assert sent["json"]["campaignName"] == "payment_invoice"
    assert sent["json"]["templateVariables"] == [
        "Invoice Pay Salon",
        "Meera Shah",
        f"{bill['total']:,.2f}",
        bill["number"],
    ]
    media = sent["json"]["media"]
    path = media.split("/api/v1", 1)[1]
    pdf = await client.get(f"{API}{path}")
    assert pdf.status_code == 200, pdf.text
    assert pdf.content.startswith(b"%PDF")
    assert bill["number"].encode() in pdf.content
    assert b"Meera Shah" in pdf.content
    listed = await client.get(f"{API}/invoices?salonId={salon_id}", headers=auth(token))
    saved = next(row for row in listed.json() if row["id"] == bill["id"])
    assert saved["whatsappStatus"] == "sent"


async def test_whatsapp_invoice_sends_pdf_template_and_blocks_duplicate(client, monkeypatch):
    _owner, token, salon_id, bill = await _paid_bill(client, "invoice-send@example.com", "Invoice Send Salon")
    sent = {}
    _fake_sandesh(monkeypatch, sent)

    unpaid_total = bill["total"]
    first = await client.post(f"{API}/invoices/{bill['id']}/whatsapp", headers=auth(token), json={})
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "sent"
    assert body["messageId"] == "wamid-invoice-1"
    assert body["phone"] == "9001110199"
    assert sent["json"]["campaignName"] == "payment_invoice"
    assert sent["json"]["whatsappNumber"] == "919001110199"
    assert sent["json"]["templateVariables"] == [
        "Invoice Send Salon",
        "Meera Shah",
        f"{unpaid_total:,.2f}",
        bill["number"],
    ]
    assert "/public/invoice-pdf/" in sent["json"]["media"]

    media = sent["json"]["media"]
    path = media.split("/api/v1", 1)[1]
    pdf = await client.get(f"{API}{path}")
    assert pdf.status_code == 200, pdf.text
    assert pdf.content.startswith(b"%PDF")
    assert bill["number"].encode() in pdf.content
    assert b"Meera Shah" in pdf.content
    assert b"Haircut" in pdf.content
    assert b"CGST" not in pdf.content
    assert b"SGST" not in pdf.content
    assert b"Total" in pdf.content

    again = await client.post(f"{API}/invoices/{bill['id']}/whatsapp", headers=auth(token), json={})
    assert again.status_code == 409, again.text
    resent = await client.post(
        f"{API}/invoices/{bill['id']}/whatsapp",
        headers=auth(token),
        json={"resend": True},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json()["status"] == "sent"
    assert sent["count"] == 2

    listed = await client.get(f"{API}/invoices?salonId={salon_id}", headers=auth(token))
    saved = next(row for row in listed.json() if row["id"] == bill["id"])
    assert saved["total"] == unpaid_total
    assert saved["whatsappStatus"] == "sent"
    assert saved["whatsappMessageId"] == "wamid-invoice-1"


async def test_whatsapp_invoice_keeps_pdf_after_failure_and_retries(client, monkeypatch):
    _owner, token, salon_id, bill = await _paid_bill(client, "invoice-fail@example.com", "Invoice Fail Salon")
    sent = {"fail": True}
    _fake_sandesh(monkeypatch, sent)

    failed = await client.post(f"{API}/invoices/{bill['id']}/whatsapp", headers=auth(token), json={})
    assert failed.status_code == 200, failed.text
    assert failed.json()["status"] == "failed"
    listed = await client.get(f"{API}/invoices?salonId={salon_id}", headers=auth(token))
    saved = next(row for row in listed.json() if row["id"] == bill["id"])
    assert saved["whatsappStatus"] == "failed"
    assert saved["total"] == bill["total"]

    media = sent["json"]["media"]
    path = media.split("/api/v1", 1)[1]
    pdf = await client.get(f"{API}{path}")
    assert pdf.status_code == 200, pdf.text
    assert pdf.content.startswith(b"%PDF")

    sent["fail"] = False
    retry = await client.post(f"{API}/invoices/{bill['id']}/whatsapp", headers=auth(token), json={})
    assert retry.status_code == 200, retry.text
    assert retry.json()["status"] == "sent"
