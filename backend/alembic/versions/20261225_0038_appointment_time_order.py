"""Require every appointment to end after it starts.

Revision ID: 0038
Revises: 0037
Create Date: 2026-12-25
"""

from __future__ import annotations

from alembic import op

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_check_constraint("ck_appointments_time_order", "appointments", "ends_at > starts_at")


def downgrade() -> None:
    op.drop_constraint("ck_appointments_time_order", "appointments", type_="check")
