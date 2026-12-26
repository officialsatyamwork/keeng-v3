"""Salon closed weekdays and holiday dates.

Revision ID: 0046
Revises: 0045
Create Date: 2026-12-26
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("salons", sa.Column("closed_weekdays", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("salons", sa.Column("closed_dates", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")))


def downgrade() -> None:
    op.drop_column("salons", "closed_dates")
    op.drop_column("salons", "closed_weekdays")
