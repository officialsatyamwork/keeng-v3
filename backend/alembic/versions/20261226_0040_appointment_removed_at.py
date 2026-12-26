"""Keep removed appointments in a recycle bin until they are restored or deleted.

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ")
    op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS ex_appointments_staff_during")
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
            AND removed_at IS NULL
            AND status NOT IN ('cancelled'::appointment_status, 'no_show'::appointment_status)
        )
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS ex_appointments_staff_during")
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
    op.execute("ALTER TABLE appointments DROP COLUMN IF EXISTS removed_at")
