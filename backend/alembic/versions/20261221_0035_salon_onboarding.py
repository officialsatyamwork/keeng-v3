"""Salon onboarding progress and demo sample data flags.

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-21
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("onboarding_step", sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("onboarding_draft", JSONB(), nullable=True))
    op.add_column(
        "customers",
        sa.Column("is_demo", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "appointments",
        sa.Column("is_demo", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("appointments", "is_demo")
    op.drop_column("customers", "is_demo")
    op.drop_column("users", "onboarding_draft")
    op.drop_column("users", "onboarding_step")
