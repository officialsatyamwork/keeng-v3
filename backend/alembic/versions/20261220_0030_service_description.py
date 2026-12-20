"""Add optional service description.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("services", sa.Column("description", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("services", "description")
