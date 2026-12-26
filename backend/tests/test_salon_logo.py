"""Existing salons can replace a missing logo without touching another salon."""

import base64
from pathlib import Path

import pytest

from app.services.uploads import uploads_root
from tests.conftest import API, auth, invite_and_accept, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")

_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
_PNG_B = _PNG + b"\x00"


def _data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


def _logo_path(logo_url: str) -> Path:
    name = logo_url.split("?", 1)[0].rsplit("/", 1)[-1]
    return uploads_root() / "salons" / name


async def test_replace_missing_logo_and_keep_the_other_salon_file(client):
    owner = await register_owner(client, email="logo-owner@glow.in", phone="9000008400")
    token = owner["accessToken"]
    first_id = owner["user"]["salons"][0]["id"]

    created = await client.post(
        f"{API}/salons",
        headers=auth(token),
        json={
            "name": "Second Logo Salon",
            "city": "Mumbai",
            "address": "Linking Road",
            "phone": "9000008401",
        },
    )
    assert created.status_code == 201, created.text
    second_id = created.json()["id"]

    first = await client.post(
        f"{API}/salons/{first_id}/logo",
        headers=auth(token),
        json={"logoDataUrl": _data_url(_PNG)},
    )
    assert first.status_code == 200, first.text
    first_url = first.json()["logoUrl"]
    assert first_url.startswith(f"/api/v1/uploads/salons/{first_id}.png?v=")
    first_file = _logo_path(first_url)
    assert first_file.is_file()
    assert first_file.read_bytes() == _PNG

    second = await client.post(
        f"{API}/salons/{second_id}/logo",
        headers=auth(token),
        json={"logoDataUrl": _data_url(_PNG_B)},
    )
    assert second.status_code == 200, second.text
    second_url = second.json()["logoUrl"]
    second_file = _logo_path(second_url)
    assert second_file.is_file()
    assert second_file.read_bytes() == _PNG_B
    assert first_file.read_bytes() == _PNG

    served = await client.get(first_url)
    assert served.status_code == 200
    assert served.content == _PNG
    other = await client.get(second_url)
    assert other.status_code == 200
    assert other.content == _PNG_B

    first_file.unlink()
    missing = await client.get(first_url)
    assert missing.status_code == 404
    still_other = await client.get(second_url)
    assert still_other.status_code == 200
    assert still_other.content == _PNG_B

    restored = await client.post(
        f"{API}/salons/{first_id}/logo",
        headers=auth(token),
        json={"logoDataUrl": _data_url(_PNG)},
    )
    assert restored.status_code == 200, restored.text
    restored_url = restored.json()["logoUrl"]
    assert restored_url != first_url
    again = await client.get(restored_url)
    assert again.status_code == 200
    assert again.content == _PNG
    assert second_file.read_bytes() == _PNG_B

    listed = await client.get(f"{API}/salons/{first_id}", headers=auth(token))
    assert listed.status_code == 200
    assert listed.json()["logoUrl"] == restored_url


async def test_trial_salon_can_replace_its_logo(client):
    owner = await register_owner(
        client, email="trial-logo@glow.in", phone="9000008600", grant_pro_plan=False
    )
    salon_id = owner["user"]["salons"][0]["id"]
    uploaded = await client.post(
        f"{API}/salons/{salon_id}/logo",
        headers=auth(owner["accessToken"]),
        json={"logoDataUrl": _data_url(_PNG)},
    )
    assert uploaded.status_code == 200, uploaded.text
    served = await client.get(uploaded.json()["logoUrl"])
    assert served.status_code == 200
    assert served.content == _PNG


async def test_super_admin_cannot_change_salon_logo(client):
    owner = await register_owner(client, email="logo-lock-owner@glow.in", phone="9000008700")
    salon_id = owner["user"]["salons"][0]["id"]
    admin = await invite_and_accept(
        client, owner["accessToken"], email="logo-lock-sa@glow.in", role="super_admin", salon_ids=[salon_id]
    )
    blocked = await client.post(
        f"{API}/salons/{salon_id}/logo",
        headers=auth(admin["token"]),
        json={"logoDataUrl": _data_url(_PNG)},
    )
    assert blocked.status_code == 403, blocked.text


async def test_logo_upload_rejects_non_image_bytes(client):
    owner = await register_owner(client, email="bad-logo@glow.in", phone="9000008500")
    salon_id = owner["user"]["salons"][0]["id"]
    rejected = await client.post(
        f"{API}/salons/{salon_id}/logo",
        headers=auth(owner["accessToken"]),
        json={"logoDataUrl": _data_url(b"not-an-image")},
    )
    assert rejected.status_code == 400, rejected.text
    assert rejected.json()["error"]["code"] == "invalid_logo"
