"""Add a catalogue background template on each salon.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("salons", sa.Column("catalogue_bg", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("salons", "catalogue_bg")
