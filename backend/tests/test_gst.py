"""Salon GST is 5%. Inclusive prices are split; exclusive prices add GST once."""

import pytest

from app.services.gst import payable, price_lines, split_inclusive
from tests.conftest import API, auth, invite_and_accept, register_owner


def test_inclusive_300_splits_to_base_and_five_percent():
    base, tax = split_inclusive(300, 5)
    assert base == 285.71
    assert tax == 14.29
    assert round(base + tax, 2) == 300
    assert payable(300, 5, True) == 300


def test_exclusive_300_adds_five_percent():
    assert payable(300, 5, False) == 315
    subtotal, discount, gst, totals = price_lines([(300, 1, 5, False, None)], 0)
    assert subtotal == 315
    assert discount == 0
    assert gst == 15
    assert totals == [315]


def test_inclusive_line_keeps_listed_price():
    base, _tax = split_inclusive(300, 5)
    subtotal, discount, gst, totals = price_lines([(base, 1, 5, True, 300)], 0)
    assert subtotal == 300
    assert gst == 14.29
    assert totals == [300]
    assert round(subtotal - discount, 2) == 300


def test_fifty_rupee_discount_comes_off_the_payable_total():
    haircut, _ = split_inclusive(99, 5)
    wash, _ = split_inclusive(345, 5)
    subtotal, discount, gst, totals = price_lines(
        [(haircut, 1, 5, True, 99), (wash, 1, 5, True, 345)],
        0,
        50,
    )
    assert subtotal == 444
    assert discount == 50
    assert round(subtotal - discount, 2) == 394
    assert totals == [87.85, 306.15]
    assert round(sum(totals), 2) == 394
    assert gst == split_inclusive(394, 5)[1]


def test_inclusive_reverse_rounding_does_not_change_payable():
    base, tax = split_inclusive(19, 5)
    assert base == 18.10
    assert tax == 0.90
    _subtotal, _discount, gst, totals = price_lines([(base, 1, 5, True, 19)], 0)
    assert gst == 0.90
    assert totals == [19]


@pytest.mark.asyncio(loop_scope="session")
async def test_invoice_inclusive_and_exclusive_service_gst(client):
    owner = await register_owner(client, email="gst-owner@example.com", business="GST Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="gst-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    headers = auth(desk["token"])

    included = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Inclusive Cut",
            "durationMinutes": 30,
            "price": 300,
            "gstRate": 18,
            "gstIncluded": True,
        },
    )
    assert included.status_code == 201, included.text
    assert included.json()["gstRate"] == 5
    assert included.json()["gstIncluded"] is True

    excluded = await client.post(
        f"{API}/services",
        headers=headers,
        json={
            "salonId": salon_id,
            "name": "Exclusive Cut",
            "durationMinutes": 30,
            "price": 300,
            "gstRate": 18,
            "gstIncluded": False,
        },
    )
    assert excluded.status_code == 201, excluded.text
    assert excluded.json()["gstRate"] == 5
    assert excluded.json()["gstIncluded"] is False

    guest = await client.post(
        f"{API}/customers",
        headers=headers,
        json={"salonId": salon_id, "fullName": "GST Guest", "phone": "9000099001"},
    )
    assert guest.status_code == 201, guest.text

    inclusive_bill = await client.post(
        f"{API}/invoices",
        headers=headers,
        json={
            "salonId": salon_id,
            "customerId": guest.json()["id"],
            "payNow": False,
            "lines": [{"kind": "service", "refId": included.json()["id"], "qty": 1}],
        },
    )
    assert inclusive_bill.status_code == 201, inclusive_bill.text
    body = inclusive_bill.json()
    assert body["subtotal"] == 300
    assert body["gst"] == 14.29
    assert body["total"] == 300
    assert body["lines"][0]["unitPrice"] == 285.71
    assert body["lines"][0]["gstRate"] == 5
    assert body["lines"][0]["gstIncluded"] is True
    assert body["lines"][0]["lineTotal"] == 300

    exclusive_bill = await client.post(
        f"{API}/invoices",
        headers=headers,
        json={
            "salonId": salon_id,
            "customerId": guest.json()["id"],
            "payNow": False,
            "lines": [{"kind": "service", "refId": excluded.json()["id"], "qty": 1}],
        },
    )
    assert exclusive_bill.status_code == 201, exclusive_bill.text
    body = exclusive_bill.json()
    assert body["subtotal"] == 315
    assert body["gst"] == 15
    assert body["total"] == 315
    assert body["lines"][0]["gstIncluded"] is False
    assert body["lines"][0]["lineTotal"] == 315
