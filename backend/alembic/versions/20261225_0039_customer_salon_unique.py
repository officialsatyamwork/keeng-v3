"""Make customer phone, email, and login unique per salon.

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-25
"""

from __future__ import annotations

from alembic import op

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing rows are already unique globally, so they stay unique inside each salon.
    # Do not merge or delete customer records.
    op.execute("DROP INDEX IF EXISTS uq_customers_email")
    op.execute("DROP INDEX IF EXISTS uq_customers_phone")
    op.execute("DROP INDEX IF EXISTS uq_customers_tenant_user")
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_salon_email ON customers (salon_id, lower(email)) WHERE email IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_salon_phone ON customers (salon_id, phone) WHERE phone IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_salon_user ON customers (salon_id, user_id) WHERE user_id IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_customers_salon_user")
    op.execute("DROP INDEX IF EXISTS uq_customers_salon_phone")
    op.execute("DROP INDEX IF EXISTS uq_customers_salon_email")
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_email ON customers (lower(email)) WHERE email IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_phone ON customers (phone) WHERE phone IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_customers_tenant_user ON customers (tenant_id, user_id) WHERE user_id IS NOT NULL"
    )
