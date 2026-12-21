import re

import pytest

from app.services import email as mailer
from tests.conftest import API, PASSWORD, auth, last_token_from_email, register_owner

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def finish_owner_login(client, response):
    """Every login stops for an email code before a session is issued."""
    body = response.json()
    if not body.get("twoFactorRequired"):
        return response
    code = re.search(r"\b(\d{6})\b", mailer.plain_body(mailer.outbox[-1])).group(1)
    return await client.post(f"{API}/auth/login/verify", json={"challengeId": body["challengeId"], "code": code})


async def test_register_creates_owner_tenant_and_first_salon(client):
    data = await register_owner(client)
    user = data["user"]
    assert user["role"] == "platform_admin"
    assert user["tenant"]["name"] == "Glow Salon"
    assert user["tenant"]["trialEndsAt"]
    assert len(user["salons"]) == 1
    assert user["canViewRevenue"] is True
    assert "branches" in user["modules"]
    # Refresh token goes in an httpOnly cookie, never in the body.
    assert "refreshToken" not in data
    cookie = [h for h in client.cookies.jar][0]
    assert cookie.name == "keeng_rt" and cookie.path == "/api/v1/auth"


async def test_register_rejects_duplicate_email_case_insensitive(client):
    await register_owner(client, email="dup@glow.in")
    r = await client.post(
        f"{API}/auth/register",
        json={
            "name": "X",
            "email": "DUP@glow.in",
            "phone": "9876500001",
            "businessName": "Other",
            "businessType": "Spa",
            "password": PASSWORD,
        },
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "email_taken"


async def test_register_validation_errors_are_field_level(client):
    r = await client.post(
        f"{API}/auth/register",
        json={
            "name": "",
            "email": "bad",
            "phone": "123",
            "businessName": "B",
            "businessType": "Salon",
            "password": "short",
        },
    )
    assert r.status_code == 422
    fields = {d["field"] for d in r.json()["error"]["details"]}
    assert {"name", "email", "phone", "password"} <= fields


async def test_login_with_phone(client):
    data = await register_owner(client, phone="9876512345")
    client.cookies.clear()
    r = await finish_owner_login(client, await client.post(f"{API}/auth/login", json={"phone": "9876512345", "password": PASSWORD}))
    assert r.status_code == 200
    assert r.json()["user"]["id"] == data["user"]["id"]
    missing = await client.post(f"{API}/auth/login", json={"phone": "9000000000", "password": PASSWORD})
    assert missing.status_code == 401 and missing.json()["error"]["code"] == "invalid_credentials"
    both = await client.post(
        f"{API}/auth/login", json={"email": "owner@glow.in", "phone": "9876512345", "password": PASSWORD}
    )
    assert both.status_code == 422
    neither = await client.post(f"{API}/auth/login", json={"password": PASSWORD})
    assert neither.status_code == 422


async def test_duplicate_phone_is_rejected(client):
    await register_owner(client, phone="9876522222")
    r = await client.post(
        f"{API}/auth/register",
        json={
            "name": "Other",
            "email": "other@glow.in",
            "phone": "9876522222",
            "businessName": "Other",
            "businessType": "Spa",
            "password": PASSWORD,
        },
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "phone_taken"


async def test_login_and_me(client):
    await register_owner(client)
    client.cookies.clear()
    r = await finish_owner_login(client, await client.post(f"{API}/auth/login", json={"email": "OWNER@glow.in", "password": PASSWORD}))
    assert r.status_code == 200
    token = r.json()["accessToken"]
    me = await client.get(f"{API}/auth/me", headers=auth(token))
    assert me.status_code == 200
    assert me.json()["email"] == "owner@glow.in"


async def test_login_wrong_password_and_unknown_email_look_the_same(client):
    await register_owner(client)
    a = await client.post(f"{API}/auth/login", json={"email": "owner@glow.in", "password": "wrong-pass"})
    b = await client.post(f"{API}/auth/login", json={"email": "nobody@glow.in", "password": "wrong-pass"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json()


async def test_login_is_rate_limited(client):
    await register_owner(client)
    codes = [
        (await client.post(f"{API}/auth/login", json={"email": "owner@glow.in", "password": "nope-nope"})).status_code
        for _ in range(11)
    ]
    assert codes[-1] == 429


async def test_me_requires_valid_token(client):
    assert (await client.get(f"{API}/auth/me")).status_code == 401
    r = await client.get(f"{API}/auth/me", headers=auth("garbage"))
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_token"


async def test_refresh_without_cookie_is_unauthorized(client):
    r = await client.post(f"{API}/auth/refresh")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "no_refresh_token"


async def test_refresh_keeps_the_session_until_logout(client):
    await register_owner(client)
    rt = client.cookies.get("keeng_rt")
    first = await client.post(f"{API}/auth/refresh")
    assert first.status_code == 200 and first.json()["accessToken"]
    set_cookie = first.headers.get("set-cookie", "")
    assert "keeng_rt=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "Path=/api/v1/auth" in set_cookie
    again = await client.post(f"{API}/auth/refresh")
    assert again.status_code == 200 and again.json()["accessToken"]
    assert client.cookies.get("keeng_rt") == rt

    assert (await client.post(f"{API}/auth/logout")).status_code == 200
    client.cookies.set("keeng_rt", rt, path="/api/v1/auth")
    signed_out = await client.post(f"{API}/auth/refresh")
    assert signed_out.status_code == 401


async def test_logout_revokes_refresh_token(client):
    await register_owner(client)
    rt = client.cookies.get("keeng_rt")
    assert (await client.post(f"{API}/auth/logout")).status_code == 200
    client.cookies.set("keeng_rt", rt, path="/api/v1/auth")
    assert (await client.post(f"{API}/auth/refresh")).status_code == 401


async def test_change_password_invalidates_old_access_tokens(client):
    data = await register_owner(client)
    old_access = data["accessToken"]
    r = await client.post(
        f"{API}/auth/change-password",
        headers=auth(old_access),
        json={"currentPassword": PASSWORD, "newPassword": "An0ther-pass!"},
    )
    assert r.status_code == 200
    assert (await client.get(f"{API}/auth/me", headers=auth(old_access))).status_code == 401
    assert (await client.get(f"{API}/auth/me", headers=auth(r.json()["accessToken"]))).status_code == 200


async def test_change_password_needs_current_password(client):
    data = await register_owner(client)
    r = await client.post(
        f"{API}/auth/change-password",
        headers=auth(data["accessToken"]),
        json={"currentPassword": "not-it-123", "newPassword": "An0ther-pass!"},
    )
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_password"


async def test_forgot_and_reset_password_flow(client):
    await register_owner(client)
    r = await client.post(f"{API}/auth/forgot-password", json={"email": "owner@glow.in"})
    assert r.status_code == 202
    token = last_token_from_email()
    r = await client.post(f"{API}/auth/reset-password", json={"token": token, "password": "Brand-new-pass1"})
    assert r.status_code == 200
    # Token is single use.
    r = await client.post(f"{API}/auth/reset-password", json={"token": token, "password": "Brand-new-pass2"})
    assert r.status_code == 400
    r = await finish_owner_login(client, await client.post(f"{API}/auth/login", json={"email": "owner@glow.in", "password": "Brand-new-pass1"}))
    assert r.status_code == 200


async def test_forgot_password_does_not_reveal_accounts(client):
    r = await client.post(f"{API}/auth/forgot-password", json={"email": "ghost@nowhere.in"})
    assert r.status_code == 202


@pytest.mark.skip(reason="Email login OTP temporarily disabled")
async def test_customer_login_needs_email_code(client):
    created = await client.post(
        f"{API}/auth/register/customer",
        json={
            "name": "Priya",
            "email": "priya-code@example.com",
            "phone": "9876543299",
            "password": PASSWORD,
            "dateOfBirth": "1995-04-02",
        },
    )
    assert created.status_code == 201, created.text
    client.cookies.clear()
    started = await client.post(f"{API}/auth/login", json={"email": "priya-code@example.com", "password": PASSWORD})
    assert started.status_code == 200
    body = started.json()
    assert body["twoFactorRequired"] is True
    assert body["accessToken"] is None
    assert client.cookies.get("keeng_rt") is None
    wrong = await client.post(f"{API}/auth/login/verify", json={"challengeId": body["challengeId"], "code": "000000"})
    assert wrong.status_code == 401
    done = await finish_owner_login(client, started)
    assert done.status_code == 200
    assert done.json()["user"]["role"] == "customer"


async def test_customer_signup(client):
    r = await client.post(
        f"{API}/auth/register/customer",
        json={
            "name": "Priya",
            "email": "priya@example.com",
            "phone": "+91 98765 43210",
            "password": PASSWORD,
            "dateOfBirth": "1995-04-02",
            "allergies": "None",
        },
    )
    assert r.status_code == 201
    u = r.json()["user"]
    assert u["role"] == "customer" and u["tenant"] is None and u["salons"] == []
    assert u["phone"] == "9876543210"
    assert u["canViewRevenue"] is False


async def test_health_and_security_headers(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert (await client.get("/ready")).json() == {"status": "ready"}
    r = await client.get(f"{API}/public/salons")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-request-id"]
    assert r.headers["cache-control"] == "no-store"


def test_settings_accept_comma_separated_cors(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setenv("CORS_ORIGINS", "https://a.com, https://b.com")
    assert Settings().cors_origins == ["https://a.com", "https://b.com"]


async def test_reinvited_super_admin_can_activate_with_password_only(client):
    owner = await register_owner(client, email="reinvite-owner@glow.in", phone="9000007771")
    salon_id = owner["user"]["salons"][0]["id"]
    created = await client.post(
        f"{API}/users",
        headers=auth(owner["accessToken"]),
        json={
            "fullName": "Riya Admin",
            "email": "riya-sa@glow.in",
            "role": "super_admin",
            "salonIds": [salon_id],
            "branchLimit": 1,
        },
    )
    assert created.status_code == 201, created.text
    token = last_token_from_email()

    preview = await client.get(f"{API}/auth/invite-preview", params={"token": token})
    assert preview.status_code == 200
    assert preview.json()["needsOnboarding"] is True

    missing_name = await client.post(f"{API}/auth/accept-invite", json={"token": token, "password": PASSWORD})
    assert missing_name.status_code == 400
    assert missing_name.json()["error"]["code"] == "salon_name_required"
    still_valid = await client.get(f"{API}/auth/invite-preview", params={"token": token})
    assert still_valid.status_code == 200

    accepted = await client.post(
        f"{API}/auth/accept-invite",
        json={"token": token, "password": PASSWORD, "salonName": "Glow Test Salon"},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["user"]["termsAcceptedAt"] is None
    terms = await client.post(
        f"{API}/auth/accept-terms",
        headers=auth(accepted.json()["accessToken"]),
        json={"acceptedTerms": True},
    )
    assert terms.status_code == 200, terms.text
    assert terms.json()["termsAcceptedAt"]
    client.cookies.clear()

    from app.db.session import get_sessionmaker
    from app.models import User
    from sqlalchemy import func, select

    async with get_sessionmaker()() as db:
        user = await db.scalar(select(User).where(func.lower(User.email) == "riya-sa@glow.in"))
        assert user is not None and user.terms_accepted_at is not None
        user.password_hash = None
        await db.commit()

    resent = await client.post(
        f"{API}/users/{created.json()['id']}/resend-invite",
        headers=auth(owner["accessToken"]),
    )
    assert resent.status_code == 200, resent.text
    again = last_token_from_email()
    preview_again = await client.get(f"{API}/auth/invite-preview", params={"token": again})
    assert preview_again.status_code == 200
    assert preview_again.json()["needsOnboarding"] is False

    reaccepted = await client.post(f"{API}/auth/accept-invite", json={"token": again, "password": PASSWORD})
    assert reaccepted.status_code == 200, reaccepted.text
    assert reaccepted.json()["user"]["role"] == "super_admin"


async def test_refresh_cookie_ignores_a_domain_that_does_not_match_the_host(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "refresh_cookie_domain", "localhost")
    r = await client.post(
        f"{API}/auth/register",
        json={
            "name": "Geeta",
            "email": "cookie-domain@glow.in",
            "phone": "9876500999",
            "businessName": "Glow Salon",
            "businessType": "Salon",
            "password": PASSWORD,
        },
    )
    assert r.status_code == 201, r.text
    set_cookie = r.headers.get("set-cookie", "")
    assert "keeng_rt=" in set_cookie
    assert "Domain=" not in set_cookie
    refreshed = await client.post(f"{API}/auth/refresh")
    assert refreshed.status_code == 200, refreshed.text


def test_samesite_none_requires_secure_cookie(monkeypatch):
    from pydantic import ValidationError

    from app.core.config import Settings

    monkeypatch.setenv("REFRESH_COOKIE_SAMESITE", "none")
    monkeypatch.setenv("REFRESH_COOKIE_SECURE", "false")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_production_refuses_default_secret(monkeypatch):
    from pydantic import ValidationError

    from app.core.config import Settings

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("JWT_SECRET", raising=False)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)
