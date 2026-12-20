"""Platform Admin store archive grouped by Super Admin account."""

import pytest

from tests.conftest import API, auth, invite_and_accept, register_owner
from tests.test_plans import _master

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_store_archive_groups_branches_by_super_admin(client):
    owner = await register_owner(client, email="archive-owner@glow.in", phone="9000005656", grant_pro_plan=True)
    first_salon = owner["user"]["salons"][0]["id"]
    extra = await client.post(
        f"{API}/salons",
        headers=auth(owner["accessToken"]),
        json={"name": "Archive Extra", "city": "Mumbai", "address": "2 Test Street", "phone": "9000005657"},
    )
    assert extra.status_code == 201, extra.text
    second_salon = extra.json()["id"]
    third = await client.post(
        f"{API}/salons",
        headers=auth(owner["accessToken"]),
        json={"name": "Archive Other", "city": "Pune", "address": "3 Test Street", "phone": "9000005658"},
    )
    assert third.status_code == 201, third.text
    third_salon = third.json()["id"]

    first_admin = await invite_and_accept(
        client, owner["accessToken"], email="archive-sa-one@glow.in", role="super_admin", salon_ids=[first_salon, second_salon],
    )
    second_admin = await invite_and_accept(
        client, owner["accessToken"], email="archive-sa-two@glow.in", role="super_admin", salon_ids=[third_salon],
    )
    staff = await invite_and_accept(
        client, first_admin["token"], email="archive-staff@glow.in", role="staff", salon_ids=[first_salon],
    )

    denied = await client.get(f"{API}/platform/store-archive", headers=auth(owner["accessToken"]))
    assert denied.status_code == 403

    master = await _master(client)
    listed = await client.get(f"{API}/platform/store-archive", headers=auth(master["accessToken"]))
    assert listed.status_code == 200, listed.text
    tenant_id = owner["user"]["tenant"]["id"]
    groups = [item for item in listed.json()["items"] if item["tenantId"] == tenant_id]
    by_admin = {item["superAdminId"]: item for item in groups}
    assert first_admin["user"]["id"] in by_admin
    assert second_admin["user"]["id"] in by_admin
    assert len(groups) == 2

    first = by_admin[first_admin["user"]["id"]]
    second = by_admin[second_admin["user"]["id"]]
    assert first["branchCount"] == 2
    assert {branch["id"] for branch in first["branches"]} == {first_salon, second_salon}
    assert first["employeeCount"] >= 1
    assert any(employee["id"] == staff["user"]["id"] for branch in first["branches"] for employee in branch["employees"])
    assert second["branchCount"] == 1
    assert second["branches"][0]["id"] == third_salon
    assert first["plan"] in {"free", "pro"}
    assert first["subscriptionStatus"]
