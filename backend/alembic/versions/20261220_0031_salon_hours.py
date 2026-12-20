"""Add salon opening and closing times.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("salons", sa.Column("opens_at", sa.Time(), nullable=True))
    op.add_column("salons", sa.Column("closes_at", sa.Time(), nullable=True))


def downgrade() -> None:
    op.drop_column("salons", "closes_at")
    op.drop_column("salons", "opens_at")
