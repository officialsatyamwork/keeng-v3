"""Send a paid GST invoice on WhatsApp as a PDF document."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import Conflict, NotFound
from app.models import Customer, Invoice, InvoiceLine, InvoiceStatus, InvoiceWhatsApp, Salon, Service, WhatsAppMessage
from app.services.invoice_pdf import invoice_pdf
from app.services.whatsapp import (
    _graph_base,
    _meta_error,
    _provider_id,
    e164,
    ensure_messaging,
    local_phone,
)

log = logging.getLogger("app.whatsapp")
SENT = {"sent", "delivered", "read"}
PDF_TTL_SECONDS = 3600


def pdf_token(invoice_id: uuid.UUID, expires: int) -> str:
    secret = get_settings().jwt_secret.encode()
    message = f"{invoice_id}:{expires}".encode()
    return hmac.new(secret, message, hashlib.sha256).hexdigest()


def pdf_token_ok(invoice_id: uuid.UUID, expires: int, token: str) -> bool:
    if expires < int(time.time()):
        return False
    expected = pdf_token(invoice_id, expires)
    return hmac.compare_digest(expected, token or "")


def public_pdf_url(invoice_id: uuid.UUID, request_base: str) -> str:
    settings = get_settings()
    expires = int(time.time()) + PDF_TTL_SECONDS
    token = pdf_token(invoice_id, expires)
    base = settings.public_api_origin(request_base)
    return f"{base}{settings.api_prefix}/public/invoice-pdf/{invoice_id}?exp={expires}&token={token}"


def _amount(invoice: Invoice) -> str:
    # payment_invoice already prints ₹ before {{3}}.
    return f"{float(invoice.total or 0):,.2f}"


def template_variables(customer: Customer, salon: Salon, invoice: Invoice) -> list[str]:
    return [
        salon.name,
        customer.full_name,
        _amount(invoice),
        invoice.number,
    ]


async def load_send(db: AsyncSession, invoice_id: uuid.UUID) -> InvoiceWhatsApp | None:
    return await db.scalar(select(InvoiceWhatsApp).where(InvoiceWhatsApp.invoice_id == invoice_id))


async def ensure_send(db: AsyncSession, invoice: Invoice) -> InvoiceWhatsApp:
    row = await load_send(db, invoice.id)
    if row is not None:
        return row
    row = InvoiceWhatsApp(invoice_id=invoice.id, salon_id=invoice.salon_id, status="idle")
    db.add(row)
    await db.flush()
    return row


def send_out(invoice: Invoice, row: InvoiceWhatsApp | None, phone: str | None) -> dict:
    status = row.status if row else None
    return {
        "invoice_id": invoice.id,
        "status": status or "idle",
        "sent_at": row.sent_at if row else None,
        "error": row.error if row else None,
        "message_id": row.provider_message_id if row else None,
        "phone": phone,
    }


async def build_pdf(db: AsyncSession, invoice: Invoice) -> tuple[bytes, str, Customer, Salon, list[InvoiceLine]]:
    salon = await db.get(Salon, invoice.salon_id)
    customer = await db.get(Customer, invoice.customer_id)
    if salon is None or customer is None:
        raise NotFound("Invoice not found")
    lines = list(
        await db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == invoice.id).order_by(InvoiceLine.name))
    )
    service_ids = {line.service_id for line in lines if line.service_id}
    services = {}
    if service_ids:
        found = await db.scalars(select(Service).where(Service.id.in_(service_ids)))
        services = {row.id: row for row in found}
    pdf_lines = [
        SimpleNamespace(
            name=line.name,
            qty=line.qty,
            unit_price=line.unit_price,
            gst_rate=line.gst_rate,
            gst_included=bool(line.gst_included) or bool(line.service_id and services.get(line.service_id) and services[line.service_id].gst_included),
            line_total=line.line_total,
        )
        for line in lines
    ]
    pdf = invoice_pdf(salon=salon, invoice=invoice, customer=customer, lines=pdf_lines)
    filename = f"{invoice.number or 'invoice'}.pdf"
    return pdf, filename, customer, salon, lines


async def _deliver_sandesh_invoice(
    *,
    phone: str,
    contact_name: str,
    variables: list[str],
    media_url: str,
) -> tuple[str, str | None, str | None]:
    settings = get_settings()
    campaign = (settings.sandesh_invoice_campaign or "payment_invoice").strip()
    payload = {
        "apiKey": settings.sandesh_api_key,
        "campaignName": campaign,
        "whatsappNumber": e164(phone),
        "contactName": (contact_name or "Customer")[:80],
        "templateVariables": variables,
        "media": media_url,
    }
    url = f"{settings.sandesh_base_url.rstrip('/')}/whatsapp/campaign/api/"
    try:
        async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
            response = await client.post(url, json=payload, headers={"Accept": "application/json"})
        data: object = {}
        if response.content:
            try:
                data = response.json()
            except json.JSONDecodeError:
                data = response.text
        detail = data.get("msg") if isinstance(data, dict) else None
        accepted = response.status_code == 200 and isinstance(detail, str) and "success" in detail.lower()
        if not accepted:
            return "failed", None, str(detail or data or f"HTTP {response.status_code}")[:500]
        return "sent", _provider_id(data), None
    except Exception as exc:
        log.exception("sandesh invoice failed")
        return "failed", None, str(exc)[:500]


async def _upload_meta_pdf(pdf: bytes, filename: str) -> str | None:
    settings = get_settings()
    url = f"{_graph_base()}/{settings.meta_phone_number_id}/media"
    try:
        async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
            response = await client.post(
                url,
                data={"messaging_product": "whatsapp", "type": "application/pdf"},
                files={"file": (filename, pdf, "application/pdf")},
                headers={"Authorization": f"Bearer {settings.meta_access_token}"},
            )
        data = response.json() if response.content else {}
        if response.status_code >= 400:
            log.warning("meta invoice media failed: %s", _meta_error(data, str(data)))
            return None
        media_id = data.get("id") if isinstance(data, dict) else None
        return str(media_id) if media_id else None
    except Exception:
        log.exception("meta invoice media failed")
        return None


async def _deliver_meta_invoice(
    *,
    phone: str,
    variables: list[str],
    pdf: bytes,
    filename: str,
    media_url: str,
) -> tuple[str, str | None, str | None]:
    settings = get_settings()
    media_id = await _upload_meta_pdf(pdf, filename)
    document: dict = {"filename": filename}
    if media_id:
        document["id"] = media_id
    else:
        document["link"] = media_url
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": e164(phone),
        "type": "template",
        "template": {
            "name": "payment_invoice",
            "language": {"code": settings.meta_template_language or "en"},
            "components": [
                {"type": "header", "parameters": [{"type": "document", "document": document}]},
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": part} for part in variables],
                },
            ],
        },
    }
    url = f"{_graph_base()}/{settings.meta_phone_number_id}/messages"
    try:
        async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
            response = await client.post(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {settings.meta_access_token}", "Accept": "application/json"},
            )
        data = response.json() if response.content else {}
        if response.status_code >= 400:
            return "failed", None, _meta_error(data, str(data))
        message_id = _provider_id(data)
        if not message_id:
            return "failed", None, "WhatsApp did not confirm the invoice message"
        return "sent", message_id, None
    except Exception as exc:
        log.exception("meta invoice failed")
        return "failed", None, str(exc)[:500]


async def send_invoice_whatsapp(
    db: AsyncSession,
    *,
    invoice: Invoice,
    request_base: str,
    resend: bool = False,
) -> InvoiceWhatsApp:
    if invoice.status != InvoiceStatus.paid:
        raise Conflict("Record payment before sending the WhatsApp invoice", code="not_paid")
    messaging = await ensure_messaging(db, invoice.salon_id)
    if not messaging.enabled or not messaging.send_invoice:
        raise Conflict("WhatsApp invoices are turned off for this salon", code="whatsapp_off")

    row = await ensure_send(db, invoice)
    if row.status == "sending":
        raise Conflict("This invoice is already being sent", code="already_sending")
    if row.status in SENT and not resend:
        raise Conflict("This invoice was already sent. Use Resend Invoice to send it again.", code="already_sent")

    pdf, filename, customer, salon, _lines = await build_pdf(db, invoice)
    phone = local_phone(customer.phone)
    row.pdf_bytes = pdf
    row.pdf_filename = filename
    row.error = None
    if not phone:
        row.status = "failed"
        row.error = "This customer has no WhatsApp number"
        await db.flush()
        return row

    row.status = "sending"
    await db.flush()

    variables = template_variables(customer, salon, invoice)
    media_url = public_pdf_url(invoice.id, request_base)
    settings = get_settings()
    body = (
        f"Hello {customer.full_name}, thank you for visiting {salon.name}. "
        f"Your paid invoice {invoice.number} for {_amount(invoice)} is attached."
    )
    note = WhatsAppMessage(
        salon_id=salon.id,
        customer_id=customer.id,
        invoice_id=invoice.id,
        phone=phone,
        direction="out",
        kind="invoice_receipt",
        body=body,
        status="logged",
    )
    db.add(note)
    await db.flush()

    if settings.sandesh_api_key:
        status, message_id, error = await _deliver_sandesh_invoice(
            phone=phone,
            contact_name=customer.full_name,
            variables=variables,
            media_url=media_url,
        )
    elif settings.whatsapp_backend == "meta" and settings.meta_access_token and settings.meta_phone_number_id:
        status, message_id, error = await _deliver_meta_invoice(
            phone=phone,
            variables=variables,
            pdf=pdf,
            filename=filename,
            media_url=media_url,
        )
    else:
        status, message_id, error = "failed", None, "WhatsApp is not connected"

    note.status = status
    note.provider_message_id = message_id
    note.error = error
    row.whatsapp_message_id = note.id
    row.provider_message_id = message_id
    row.error = error
    if status == "sent":
        row.status = "sent"
        row.sent_at = datetime.now(UTC)
    else:
        row.status = "failed"
        row.sent_at = None
    await db.flush()
    return row


def provider_ready() -> bool:
    settings = get_settings()
    if settings.sandesh_api_key:
        return True
    return (
        settings.whatsapp_backend == "meta"
        and bool(settings.meta_access_token and settings.meta_phone_number_id)
    )


async def send_after_payment(db: AsyncSession, invoice: Invoice, request_base: str) -> InvoiceWhatsApp | None:
    """Send the paid invoice once. Payment stays recorded if WhatsApp fails."""
    if invoice.status != InvoiceStatus.paid or not provider_ready():
        return None
    try:
        existing = await load_send(db, invoice.id)
        if existing and existing.status in SENT | {"sending"}:
            return existing
        return await send_invoice_whatsapp(db, invoice=invoice, request_base=request_base, resend=False)
    except Conflict:
        return await load_send(db, invoice.id)
    except Exception:
        log.exception("whatsapp invoice after payment failed")
        return await load_send(db, invoice.id)
