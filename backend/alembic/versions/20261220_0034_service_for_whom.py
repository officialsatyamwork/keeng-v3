"""Tag catalogue services as All, Women, or Men.

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-20
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

from app.data.service_catalogue import infer_for_whom

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "services",
        sa.Column("for_whom", sa.String(length=12), server_default="all", nullable=False),
    )
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, name, category FROM services")).mappings()
    for row in rows:
        who = infer_for_whom(row["name"], row["category"])
        if who != "all":
            conn.execute(
                sa.text("UPDATE services SET for_whom = :who WHERE id = :id"),
                {"who": who, "id": row["id"]},
            )


def downgrade() -> None:
    op.drop_column("services", "for_whom")
