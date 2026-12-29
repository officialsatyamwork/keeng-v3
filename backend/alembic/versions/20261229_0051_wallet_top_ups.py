"""Record wallet top-ups so cash and bank receipts can be reconciled.

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS wallet_top_ups (
            id uuid PRIMARY KEY,
            tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            salon_id uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
            customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
            amount numeric(12, 2) NOT NULL,
            bonus numeric(12, 2) NOT NULL DEFAULT 0,
            pay_method varchar(20) NOT NULL DEFAULT 'cash',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_wallet_top_ups_salon_created ON wallet_top_ups (salon_id, created_at)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_wallet_top_ups_salon_created")
    op.execute("DROP TABLE IF EXISTS wallet_top_ups")
