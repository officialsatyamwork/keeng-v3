"""GST invoice PDF. Helvetica only, so no extra library is required."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from app.models import Customer, Invoice, InvoiceLine, Salon
from app.services.gst import gross_from_net, money

KOLKATA = ZoneInfo("Asia/Kolkata")


def _safe(value: object) -> str:
    text = str(value or "").replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return text.encode("latin-1", "replace").decode("latin-1")


def _rs(value: object) -> str:
    return f"Rs {money(value):,.2f}"


def _discount_label(invoice: Invoice) -> str:
    stored = getattr(invoice, "discount_percent", None)
    percent = float(stored or 0) if stored is not None else 0
    if stored is None:
        subtotal = money(invoice.subtotal)
        discount = money(invoice.discount)
        if subtotal > 0 and discount > 0:
            guessed = money(discount / subtotal * 100)
            if money(subtotal * guessed / 100) == discount:
                percent = guessed
    if percent <= 0:
        return "Discount"
    text = str(int(percent)) if percent == int(percent) else f"{percent:.2f}".rstrip("0").rstrip(".")
    return f"Discount {text}%"


def listed_amount(line: InvoiceLine) -> float:
    qty = max(1, int(line.qty or 1))
    rate = float(line.gst_rate or 0)
    net = money(float(line.unit_price or 0) * qty)
    if rate:
        return gross_from_net(net, rate)
    return money(line.line_total or net)


def invoice_pdf(
    *,
    salon: Salon,
    invoice: Invoice,
    customer: Customer | None,
    lines: list[InvoiceLine],
) -> bytes:
    """A one-page GST invoice using the same totals stored on the bill."""
    gst = money(invoice.gst)
    half = money(gst / 2)
    other = money(gst - half)
    show_gst = any(float(line.gst_rate or 0) > 0 and not bool(line.gst_included) for line in lines)
    when = invoice.paid_at or invoice.created_at or datetime.now(KOLKATA)
    if when.tzinfo is None:
        when = when.replace(tzinfo=KOLKATA)
    stamp = when.astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p")
    status = invoice.status.value if hasattr(invoice.status, "value") else str(invoice.status or "")
    method = invoice.pay_method or "-"
    commands: list[str] = []

    def text(x: float, y: float, size: int, value: object, *, bold: bool = False) -> None:
        font = "F2" if bold else "F1"
        commands.append(f"BT /{font} {size} Tf 1 0 0 1 {x:.1f} {y:.1f} Tm ({_safe(value)}) Tj ET")

    def rule(y: float) -> None:
        commands.append(f"0.6 w 48 {y:.1f} m 547 {y:.1f} l S")

    commands.append("0 0 0 rg")
    commands.append("0 792 595 50 re f")
    commands.append("1 1 1 rg")
    text(48, 812, 18, salon.name or "Salon", bold=True)
    commands.append("0 0 0 rg")
    y = 772
    place = ", ".join(part for part in (salon.address, getattr(salon, "city", None)) if part)
    if place:
        text(48, y, 10, place)
        y -= 14
    if salon.phone:
        text(48, y, 10, f"Phone {salon.phone}")
        y -= 14
    y -= 6
    rule(y)
    y -= 22
    text(48, y, 13, "INVOICE", bold=True)
    text(360, y, 11, invoice.number or "Bill", bold=True)
    y -= 16
    text(48, y, 10, stamp)
    text(360, y, 10, f"Status: {status}")
    y -= 20
    text(48, y, 11, "Bill to", bold=True)
    y -= 14
    text(48, y, 11, customer.full_name if customer else "Guest")
    y -= 14
    if customer and customer.phone:
        text(48, y, 10, customer.phone)
        y -= 13
    if customer and customer.email:
        text(48, y, 10, customer.email)
        y -= 13
    y -= 8
    rule(y)
    y -= 18
    text(48, y, 10, "Service", bold=True)
    text(340, y, 10, "Qty", bold=True)
    text(430, y, 10, "Amount", bold=True)
    y -= 8
    rule(y)
    y -= 16
    for line in lines:
        if y < 180:
            break
        qty = max(1, int(line.qty or 1))
        text(48, y, 10, line.name)
        text(340, y, 10, str(qty))
        text(430, y, 10, _rs(listed_amount(line)))
        y -= 15
    if not lines:
        text(48, y, 10, "No items")
        y -= 15
    y -= 4
    rule(y)
    y -= 18
    rows = [
        ("Subtotal", _rs(invoice.subtotal), False),
        (_discount_label(invoice), f"-{_rs(invoice.discount)}" if money(invoice.discount) else _rs(0), False),
    ]
    if show_gst:
        rows.extend([
            ("CGST", _rs(half), False),
            ("SGST", _rs(other), False),
        ])
    rows.append(("Total", _rs(invoice.total), True))
    for label, amount, bold in rows:
        text(340, y, 11 if bold else 10, label, bold=bold)
        text(430, y, 11 if bold else 10, amount, bold=bold)
        y -= 16
    y -= 6
    rule(y)
    y -= 20
    text(48, y, 10, f"Payment method: {method}")
    y -= 14
    text(48, y, 10, f"Payment status: {status}")
    y -= 28
    text(48, y, 10, f"Thank you for visiting {salon.name or 'Salon'}")

    stream = "\n".join(commands).encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>"
        ),
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    ]
    parts = [b"%PDF-1.4\n"]
    offsets = [0]
    for number, obj in enumerate(objects, start=1):
        offsets.append(sum(len(part) for part in parts))
        parts.append(f"{number} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref_at = sum(len(part) for part in parts)
    xref = [f"xref\n0 {len(objects) + 1}\n".encode(), b"0000000000 65535 f \n"]
    for offset in offsets[1:]:
        xref.append(f"{offset:010d} 00000 n \n".encode())
    trailer = (
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n".encode()
    )
    return b"".join(parts + xref + [trailer])
