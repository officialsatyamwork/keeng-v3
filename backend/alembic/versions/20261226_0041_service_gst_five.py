"""Salon services use 5% GST. Existing invoices keep their stored amounts.

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE services ALTER COLUMN gst_rate SET DEFAULT 5")
    op.execute("UPDATE services SET gst_rate = 5")
    op.execute(
        "ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS gst_included BOOLEAN NOT NULL DEFAULT false"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE invoice_lines DROP COLUMN IF EXISTS gst_included")
    op.execute("ALTER TABLE services ALTER COLUMN gst_rate SET DEFAULT 18")
