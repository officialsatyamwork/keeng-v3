"""Add phone, WhatsApp, and online-platform booking sources.

Revision ID: 0045
Revises: 0044
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op

revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE appointment_source ADD VALUE IF NOT EXISTS 'phone'")
    op.execute("ALTER TYPE appointment_source ADD VALUE IF NOT EXISTS 'whatsapp'")
    op.execute("ALTER TYPE appointment_source ADD VALUE IF NOT EXISTS 'online_platform'")


def downgrade() -> None:
    # PostgreSQL cannot drop enum values safely while rows may still use them.
    pass
