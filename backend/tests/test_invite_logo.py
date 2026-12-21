"""Salon invite accept with and without a logo upload."""

import base64

import pytest

from tests.conftest import API, PASSWORD, auth, last_token_from_email, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

# 1x1 PNG
_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


async def _invite_super_admin(client, *, email: str, phone: str, salon_phone: str) -> str:
    owner = await register_owner(client, email=f"owner-{email}", phone=salon_phone)
    salon_id = owner["user"]["salons"][0]["id"]
    created = await client.post(
        f"{API}/users",
        headers=auth(owner["accessToken"]),
        json={
            "fullName": "Logo Owner",
            "email": email,
            "phone": phone,
            "role": "super_admin",
            "salonIds": [salon_id],
            "branchLimit": 1,
        },
    )
    assert created.status_code == 201, created.text
    return last_token_from_email()


async def test_accept_invite_without_logo(client):
    token = await _invite_super_admin(
        client, email="nologo-sa@glow.in", phone="9000008101", salon_phone="9000008100"
    )
    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={"token": token, "password": PASSWORD, "salonName": "No Logo Salon"},
    )
    assert accepted.status_code == 200, accepted.text
    salon = accepted.json()["user"]["salons"][0]
    assert salon["name"] == "No Logo Salon"
    assert not salon.get("logoUrl")


async def test_accept_invite_with_logo_under_limit(client):
    token = await _invite_super_admin(
        client, email="logo-sa@glow.in", phone="9000008201", salon_phone="9000008200"
    )
    # Larger than nginx's default 1 MB once base64-encoded, still under the 1.5 MB file limit.
    payload = _PNG + (b"\x00" * 1_200_000)
    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={
            "token": token,
            "password": PASSWORD,
            "salonName": "Logo Salon",
            "logoDataUrl": _data_url(payload),
        },
    )
    assert accepted.status_code == 200, accepted.text
    salon = accepted.json()["user"]["salons"][0]
    assert salon["logoUrl"]
    logo = await client.get(salon["logoUrl"])
    assert logo.status_code == 200
    assert logo.content.startswith(_PNG[:8])
    # Reload must still resolve the same stored file.
    again = await client.get(salon["logoUrl"])
    assert again.status_code == 200
    assert again.content == logo.content


async def test_accept_invite_rejects_logo_over_1_5_mb(client):
    token = await _invite_super_admin(
        client, email="biglogo-sa@glow.in", phone="9000008301", salon_phone="9000008300"
    )
    payload = _PNG + (b"\x00" * 1_500_000)
    rejected = await client.post(
        f"{API}/auth/accept-invite",
        json={
            "token": token,
            "password": PASSWORD,
            "salonName": "Big Logo Salon",
            "logoDataUrl": _data_url(payload),
        },
    )
    assert rejected.status_code == 400, rejected.text
    assert rejected.json()["error"]["code"] == "logo_too_large"
    still_valid = await client.get(f"{API}/auth/invite-preview", params={"token": token})
    assert still_valid.status_code == 200
