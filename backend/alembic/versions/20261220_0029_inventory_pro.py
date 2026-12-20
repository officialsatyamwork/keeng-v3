"""Move Inventory onto the Pro/Business plan group.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-20
"""

from __future__ import annotations

from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE features SET group_key = 'business', description = 'Products and stock' "
        "WHERE key = 'inventory'"
    )
    op.execute(
        "UPDATE features SET description = 'Appointments, customers, staff, and bills' "
        "WHERE key = 'operations'"
    )
    op.execute(
        "UPDATE features SET description = 'Inventory, membership, marketing, reports, branches, and settings' "
        "WHERE key = 'business'"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE features SET group_key = 'operations', description = 'Products and stock' "
        "WHERE key = 'inventory'"
    )
    op.execute(
        "UPDATE features SET description = 'Appointments, customers, staff, bills, and stock' "
        "WHERE key = 'operations'"
    )
    op.execute(
        "UPDATE features SET description = 'Membership, marketing, reports, branches, and settings' "
        "WHERE key = 'business'"
    )
