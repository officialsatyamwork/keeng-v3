"""Random hexadecimal IDs for invited team roles only.

Format:  PREFIX-XXXXXXXXXXXXXXXX  (16 random hex digits)
  SA-…  super admin
  A-…   admin
  M-…   manager
  E-…   employee
  ST-…  staff
"""

from __future__ import annotations

import re
import secrets

from sqlalchemy import func, select

from app.models import Role

_PREFIX = {
    "super_admin": "SA",
    "admin": "A",
    "manager": "M",
    "employee": "E",
    "staff": "ST",
}

_HEX_BYTES = 8  # → 16 hex digits
_HEX_DIGITS = _HEX_BYTES * 2  # 16
_TEAM_ROLES = {
    Role.super_admin.value,
    Role.admin.value,
    Role.manager.value,
    Role.employee.value,
    Role.staff.value,
}


def role_kind(role: Role | str | None) -> str | None:
    key = getattr(role, "value", role) if role is not None else None
    if key in _TEAM_ROLES:
        return key
    return None


def new_hex_code(kind: str) -> str:
    """Random ID such as SA-A3F91C2B7E4D0192."""
    prefix = _PREFIX[kind]
    return f"{prefix}-{secrets.token_hex(_HEX_BYTES).upper()}"


def normalize_hex_query(raw: str) -> str:
    """Strip dashes/spaces and known prefixes so search matches either form."""
    text = (raw or "").strip().upper().replace(" ", "").replace("-", "")
    for prefix in ("SA", "ST", "A", "M", "E"):
        if text.startswith(prefix) and len(text) > len(prefix):
            rest = text[len(prefix) :]
            if re.fullmatch(r"[0-9A-F]+", rest):
                return rest
    return text


def hex_body_len(code: str | None) -> int:
    if not code or "-" not in code:
        return 0
    return len(code.split("-", 1)[1])


async def allocate_user_hex(db, role: Role | str) -> str | None:
    """Unique random hex for invited team roles only."""
    from app.models import User

    kind = role_kind(role)
    if not kind:
        return None
    for _ in range(12):
        code = new_hex_code(kind)
        taken = await db.scalar(select(func.count()).select_from(User).where(User.hex_code == code))
        if not taken:
            return code
    return f"{_PREFIX[kind]}-{secrets.token_hex(_HEX_BYTES + 2).upper()}"


async def ensure_full_user_hex(db, user) -> bool:
    """Assign a hex if missing, or replace legacy 8-digit IDs with 16-digit ones.

    Returns True when the row was updated. Existing bookmarks with short IDs will
    stop matching until the user opens desk via the new hex from /auth/me.
    """
    kind = role_kind(getattr(user, "role", None))
    if not kind or not getattr(user, "is_active", True):
        return False
    if hex_body_len(getattr(user, "hex_code", None)) >= _HEX_DIGITS:
        return False
    user.hex_code = await allocate_user_hex(db, user.role)
    return True
