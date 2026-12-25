"""Prevent overlapping occupying appointments for the same stylist.

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-25
"""

from __future__ import annotations

from alembic import op

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.execute(
        """
        ALTER TABLE appointments
        ADD CONSTRAINT ex_appointments_staff_during
        EXCLUDE USING gist (
            staff_user_id WITH =,
            tstzrange(starts_at, ends_at, '[)') WITH &&
        )
        WHERE (
            staff_user_id IS NOT NULL
            AND status NOT IN ('cancelled'::appointment_status, 'no_show'::appointment_status)
        )
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS ex_appointments_staff_during")
