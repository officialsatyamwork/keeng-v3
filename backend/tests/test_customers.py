from datetime import UTC, datetime, timedelta

import pytest

from app.services import email as mailer
from tests.conftest import API, PASSWORD, auth, grant_skills, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_same_salon_reuses_one_customer_profile(client):
    owner = await register_owner(client, email="dedupe-owner@example.com", business="Dedupe Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="dedupe-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    token = desk["token"]
    service = await client.post(
        f"{API}/services",
        headers=auth(token),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 500},
    )
    assert service.status_code == 201, service.text
    await grant_skills(client, auth(token), salon_id, desk["user"]["id"], [service.json()["id"]])

    created = await client.post(
        f"{API}/customers",
        headers=auth(token),
        json={"salonId": salon_id, "fullName": "Asha Rao", "phone": "9000000001", "email": "asha.rao@example.com"},
    )
    assert created.status_code == 201, created.text
    customer_id = created.json()["id"]

    same_phone = await client.post(
        f"{API}/customers",
        headers=auth(token),
        json={"salonId": salon_id, "fullName": "Asha R.", "phone": "9000000001", "email": "other@example.com"},
    )
    assert same_phone.status_code == 409, same_phone.text
    assert same_phone.json()["error"]["code"] == "customer_exists"
    assert "already a customer" in same_phone.json()["error"]["message"]

    same_email = await client.post(
        f"{API}/customers",
        headers=auth(token),
        json={"salonId": salon_id, "fullName": "Someone Else", "phone": "9000000002", "email": "Asha.Rao@example.com"},
    )
    assert same_email.status_code == 409, same_email.text

    booked = await client.post(
        f"{API}/appointments",
        headers=auth(token),
        json={
            "salonId": salon_id,
            "serviceId": service.json()["id"],
            "startsAt": "2027-06-15T11:00:00+05:30",
            "staffUserId": desk["user"]["id"],
            "customerName": "Asha Walk-in",
            "customerPhone": "9000000001",
        },
    )
    assert booked.status_code == 201, booked.text
    assert booked.json()["customerId"] == customer_id
    assert booked.json()["customerName"] == "Asha Rao"

    bill = await client.post(
        f"{API}/invoices",
        headers=auth(token),
        json={
            "salonId": salon_id,
            "customerName": "Another Name",
            "customerPhone": "9000000001",
            "payNow": True,
            "payMethod": "cash",
            "staffUserId": desk["user"]["id"],
            "lines": [{"kind": "service", "refId": service.json()["id"], "qty": 1}],
        },
    )
    assert bill.status_code == 201, bill.text
    assert bill.json()["customerId"] == customer_id
    assert bill.json()["customerName"] == "Asha Rao"

    listed = await client.get(f"{API}/customers?salonId={salon_id}", headers=auth(token))
    assert listed.status_code == 200, listed.text
    assert [row["id"] for row in listed.json() if row["phone"] == "9000000001"] == [customer_id]

    other = await register_owner(client, email="dedupe-other@example.com", business="Other Salon")
    other_salon = other["user"]["salons"][0]["id"]
    other_desk = await invite_and_accept(
        client, other["accessToken"], email="dedupe-other-desk@example.com", role="employee", salon_ids=[other_salon]
    )
    other_token = other_desk["token"]
    created_other = await client.post(
        f"{API}/customers",
        headers=auth(other_token),
        json={"salonId": other_salon, "fullName": "Asha Again", "phone": "9000000001", "email": "asha.rao@example.com"},
    )
    assert created_other.status_code == 201, created_other.text
    assert created_other.json()["id"] != customer_id

    other_service = await client.post(
        f"{API}/services",
        headers=auth(other_token),
        json={"salonId": other_salon, "name": "Colour", "durationMinutes": 45, "price": 900},
    )
    assert other_service.status_code == 201, other_service.text
    await grant_skills(client, auth(other_token), other_salon, other_desk["user"]["id"], [other_service.json()["id"]])
    visit = await client.post(
        f"{API}/appointments",
        headers=auth(other_token),
        json={
            "salonId": other_salon,
            "serviceId": other_service.json()["id"],
            "startsAt": "2027-06-16T12:00:00+05:30",
            "staffUserId": other_desk["user"]["id"],
            "customerName": "Asha Again",
            "customerPhone": "9000000001",
        },
    )
    assert visit.status_code == 201, visit.text
    assert visit.json()["customerId"] == created_other.json()["id"]
    seen = await client.get(f"{API}/customers?salonId={other_salon}", headers=auth(other_token))
    assert [row["id"] for row in seen.json() if row["phone"] == "9000000001"] == [created_other.json()["id"]]
    hidden = await client.get(f"{API}/customers?salonId={salon_id}", headers=auth(token))
    assert created_other.json()["id"] not in [row["id"] for row in hidden.json()]


async def test_desk_booking_shows_on_the_customer_login(client):
    """A visit saved by the salon shows for the customer who uses that phone."""
    owner = await register_owner(client, email="link-owner@example.com", business="Link Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="link-desk@example.com", role="manager", salon_ids=[salon_id]
    )
    stylist = await invite_and_accept(
        client, owner["accessToken"], email="link-stylist@example.com", role="employee", salon_ids=[salon_id]
    )
    service = await client.post(
        f"{API}/services",
        headers=auth(desk["token"]),
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 45, "price": 2000},
    )
    assert service.status_code == 201, service.text
    service_id = service.json()["id"]
    await grant_skills(client, auth(desk["token"]), salon_id, stylist["user"]["id"], [service_id])
    first_start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=14, minute=0, second=0, microsecond=0)
    later_start = first_start + timedelta(days=1)

    booked_first = await client.post(
        f"{API}/appointments",
        headers=auth(desk["token"]),
        json={
            "salonId": salon_id,
            "serviceId": service_id,
            "startsAt": first_start.isoformat().replace("+00:00", "Z"),
            "staffUserId": stylist["user"]["id"],
            "customerName": "customer 1",
            "customerPhone": "9000003331",
            "customerEmail": "link-customer@example.com",
        },
    )
    assert booked_first.status_code == 201, booked_first.text
    mailer.outbox.clear()
    registered = await client.post(
        f"{API}/auth/register/customer",
        json={
            "name": "customer 1",
            "email": "link-customer@example.com",
            "phone": "9000003331",
            "password": PASSWORD,
            "dateOfBirth": "1996-04-02",
        },
    )
    assert registered.status_code == 201, registered.text
    token = registered.json()["accessToken"]
    assert not any(msg["To"].lower() == "link-customer@example.com" for msg in mailer.outbox)

    mine = await client.get(f"{API}/appointments", headers=auth(token))
    assert mine.status_code == 200, mine.text
    assert [row["serviceName"] for row in mine.json()] == ["Haircut"]
    bell = await client.get(f"{API}/notifications", headers=auth(token))
    assert bell.status_code == 200, bell.text
    assert any(row["title"] == "Booking confirmed" for row in bell.json())

    later = await client.post(
        f"{API}/appointments",
        headers=auth(desk["token"]),
        json={
            "salonId": salon_id,
            "serviceId": service_id,
            "startsAt": later_start.isoformat().replace("+00:00", "Z"),
            "staffUserId": stylist["user"]["id"],
            "customerId": booked_first.json()["customerId"],
        },
    )
    assert later.status_code == 201, later.text
    again = await client.get(f"{API}/appointments", headers=auth(token))
    assert again.status_code == 200, again.text
    assert len(again.json()) == 2
    home = await client.get(f"{API}/dashboard", headers=auth(token))
    assert home.status_code == 200, home.text
    assert home.json()["cards"][0]["value"] == 2


async def test_customer_file_keeps_month_day_and_optional_dates(client):
    owner = await register_owner(client, email="dates-owner@example.com", business="Dates Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="dates-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    created = await client.post(
        f"{API}/customers",
        headers=auth(desk["token"]),
        json={
            "salonId": salon_id,
            "fullName": "Meera Shah",
            "phone": "9000004441",
            "dateOfBirth": "04/02",
            "anniversaryOn": "11/20",
            "specialOn": "08/15",
            "specialLabel": "Engagement",
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["dateOfBirth"] == "2000-04-02"
    assert body["anniversaryOn"] == "2000-11-20"
    assert body["specialOn"] == "2000-08-15"
    assert body["specialLabel"] == "Engagement"

    patched = await client.patch(
        f"{API}/customers/{body['id']}",
        headers=auth(desk["token"]),
        json={"dateOfBirth": "12/25", "anniversaryOn": None, "specialOn": "01/01", "specialLabel": "Housewarming"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["dateOfBirth"] == "2000-12-25"
    assert patched.json()["anniversaryOn"] is None
    assert patched.json()["specialOn"] == "2000-01-01"
    assert patched.json()["specialLabel"] == "Housewarming"


async def test_bill_keeps_optional_customer_email(client):
    owner = await register_owner(client, email="bill-email-owner@example.com", business="Bill Email Salon")
    salon_id = owner["user"]["salons"][0]["id"]
    desk = await invite_and_accept(
        client, owner["accessToken"], email="bill-email-desk@example.com", role="employee", salon_ids=[salon_id]
    )
    headers = auth(desk["token"])
    service = await client.post(
        f"{API}/services",
        headers=headers,
        json={"salonId": salon_id, "name": "Haircut", "durationMinutes": 30, "price": 400},
    )
    assert service.status_code == 201, service.text

    blank = await client.post(
        f"{API}/invoices",
        headers=headers,
        json={
            "salonId": salon_id,
            "customerName": "Walk In",
            "customerPhone": "9000088001",
            "customerEmail": "",
            "payNow": False,
            "staffUserId": desk["user"]["id"],
            "lines": [{"kind": "service", "refId": service.json()["id"], "qty": 1}],
        },
    )
    assert blank.status_code == 201, blank.text
    assert blank.json()["customerEmail"] is None

    saved = await client.post(
        f"{API}/invoices",
        headers=headers,
        json={
            "salonId": salon_id,
            "customerName": "Mail Guest",
            "customerPhone": "9000088002",
            "customerEmail": "Mail.Guest@example.com",
            "payNow": False,
            "staffUserId": desk["user"]["id"],
            "lines": [{"kind": "service", "refId": service.json()["id"], "qty": 1}],
        },
    )
    assert saved.status_code == 201, saved.text
    assert saved.json()["customerEmail"] == "mail.guest@example.com"

    listed = await client.get(f"{API}/customers?salonId={salon_id}", headers=headers)
    match = next(row for row in listed.json() if row["phone"] == "9000088002")
    assert match["email"] == "mail.guest@example.com"
