"""Store optional anniversary and special days on the customer file.

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE customers ADD COLUMN IF NOT EXISTS anniversary_on DATE")
    op.execute("ALTER TABLE customers ADD COLUMN IF NOT EXISTS special_on DATE")


def downgrade() -> None:
    op.execute("ALTER TABLE customers DROP COLUMN IF EXISTS special_on")
    op.execute("ALTER TABLE customers DROP COLUMN IF EXISTS anniversary_on")
