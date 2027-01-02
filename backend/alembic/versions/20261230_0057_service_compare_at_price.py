"""Keep an optional original service price for catalogue strikethrough.

Revision ID: 0057
Revises: 0056
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0057"
down_revision = "0056"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE services ADD COLUMN IF NOT EXISTS compare_at_price NUMERIC(12, 2)")


def downgrade() -> None:
    op.execute("ALTER TABLE services DROP COLUMN IF EXISTS compare_at_price")
