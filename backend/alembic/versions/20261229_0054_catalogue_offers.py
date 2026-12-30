"""Catalogue coupon offers and the offers attached to a booking.

Revision ID: 0054
Revises: 0053
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op

revision = "0054"
down_revision = "0053"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS offers (
            id uuid PRIMARY KEY,
            tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            salon_id uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
            name varchar(120) NOT NULL,
            headline varchar(160) NOT NULL,
            eligibility varchar(240) NOT NULL DEFAULT '',
            kind varchar(20) NOT NULL DEFAULT 'special',
            discount_type varchar(20) NOT NULL DEFAULT 'percent',
            discount_value numeric(12, 2) NOT NULL,
            max_discount numeric(12, 2),
            min_amount numeric(12, 2) NOT NULL DEFAULT 0,
            starts_at timestamptz,
            ends_at timestamptz,
            is_active boolean NOT NULL DEFAULT true,
            show_in_catalogue boolean NOT NULL DEFAULT false,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_offers_salon ON offers (salon_id, kind)")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS offer_services (
            id uuid PRIMARY KEY,
            offer_id uuid NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
            service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_offer_services_offer_svc ON offer_services (offer_id, service_id)"
    )
    op.execute("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS offer_id uuid REFERENCES offers(id) ON DELETE SET NULL")
    op.execute(
        "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS addon_offer_id uuid REFERENCES offers(id) ON DELETE SET NULL"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE appointments DROP COLUMN IF EXISTS addon_offer_id")
    op.execute("ALTER TABLE appointments DROP COLUMN IF EXISTS offer_id")
    op.execute("DROP TABLE IF EXISTS offer_services")
    op.execute("DROP TABLE IF EXISTS offers")
