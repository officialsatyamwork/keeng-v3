"""Keep the name of a customer's special day with the date.

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE customers ADD COLUMN IF NOT EXISTS special_label VARCHAR(80)")


def downgrade() -> None:
    op.execute("ALTER TABLE customers DROP COLUMN IF EXISTS special_label")
