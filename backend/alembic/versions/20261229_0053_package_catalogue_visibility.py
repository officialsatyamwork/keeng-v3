"""Catalogue visibility and featured flags for salon packages.

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op

revision = "0053"
down_revision = "0052"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE packages ADD COLUMN IF NOT EXISTS show_in_catalogue boolean NOT NULL DEFAULT false"
    )
    op.execute(
        "ALTER TABLE packages ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE packages DROP COLUMN IF EXISTS is_featured")
    op.execute("ALTER TABLE packages DROP COLUMN IF EXISTS show_in_catalogue")
