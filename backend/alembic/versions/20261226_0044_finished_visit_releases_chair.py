"""Free the stylist chair when a visit is completed or billed.

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None

_WHERE = """
            staff_user_id IS NOT NULL
            AND removed_at IS NULL
            AND status NOT IN (
                'cancelled'::appointment_status,
                'no_show'::appointment_status,
                'completed'::appointment_status,
                'billed'::appointment_status
            )
"""

_WHERE_DOWN = """
            staff_user_id IS NOT NULL
            AND removed_at IS NULL
            AND status NOT IN ('cancelled'::appointment_status, 'no_show'::appointment_status)
"""


def upgrade() -> None:
    op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS ex_appointments_staff_during")
    op.execute(
        f"""
        ALTER TABLE appointments
        ADD CONSTRAINT ex_appointments_staff_during
        EXCLUDE USING gist (
            staff_user_id WITH =,
            tstzrange(starts_at, ends_at, '[)') WITH &&
        )
        WHERE ({_WHERE})
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS ex_appointments_staff_during")
    op.execute(
        f"""
        ALTER TABLE appointments
        ADD CONSTRAINT ex_appointments_staff_during
        EXCLUDE USING gist (
            staff_user_id WITH =,
            tstzrange(starts_at, ends_at, '[)') WITH &&
        )
        WHERE ({_WHERE_DOWN})
        """
    )
