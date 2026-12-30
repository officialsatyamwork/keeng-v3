"""Keep the percent used for a bill discount.

Revision ID: 0056
Revises: 0055
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0056"
down_revision = "0055"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5, 2)")


def downgrade() -> None:
    op.execute("ALTER TABLE invoices DROP COLUMN IF EXISTS discount_percent")
