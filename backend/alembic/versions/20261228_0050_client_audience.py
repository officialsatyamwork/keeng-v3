"""Staff client audience and customer gender for booking.

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-28
"""

from __future__ import annotations

from alembic import op

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS client_audience varchar(12) NOT NULL DEFAULT 'all'"
    )
    op.execute("ALTER TABLE customers ADD COLUMN IF NOT EXISTS gender varchar(12)")


def downgrade() -> None:
    op.execute("ALTER TABLE customers DROP COLUMN IF EXISTS gender")
    op.execute("ALTER TABLE staff_profiles DROP COLUMN IF EXISTS client_audience")
