"""Merge duplicate unnamed Walk-in customer profiles.

Revision ID: 0047
Revises: 0046
Create Date: 2026-12-27
"""

from __future__ import annotations

from alembic import op

revision = "0047"
down_revision = "0046"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        DO $$
        DECLARE
          rec record;
          keeper uuid;
          dup uuid;
        BEGIN
          FOR rec IN
            SELECT salon_id
            FROM customers
            WHERE phone IS NULL
              AND email IS NULL
              AND lower(btrim(full_name)) IN ('walk-in', 'walk in')
            GROUP BY salon_id
            HAVING count(*) > 1
          LOOP
            SELECT id INTO keeper
            FROM customers
            WHERE salon_id = rec.salon_id
              AND phone IS NULL
              AND email IS NULL
              AND lower(btrim(full_name)) IN ('walk-in', 'walk in')
            ORDER BY created_at, id
            LIMIT 1;

            FOR dup IN
              SELECT id
              FROM customers
              WHERE salon_id = rec.salon_id
                AND phone IS NULL
                AND email IS NULL
                AND lower(btrim(full_name)) IN ('walk-in', 'walk in')
                AND id <> keeper
            LOOP
              UPDATE appointments SET customer_id = keeper WHERE customer_id = dup;
              UPDATE invoices SET customer_id = keeper WHERE customer_id = dup;
              UPDATE customer_packages SET customer_id = keeper WHERE customer_id = dup;
              UPDATE customer_memberships SET customer_id = keeper WHERE customer_id = dup;
              UPDATE whatsapp_messages SET customer_id = keeper WHERE customer_id = dup;
              UPDATE whatsapp_threads SET customer_id = keeper WHERE customer_id = dup;
              UPDATE customers k SET
                loyalty_points = COALESCE(k.loyalty_points, 0) + COALESCE(d.loyalty_points, 0),
                real_wallet = COALESCE(k.real_wallet, 0) + COALESCE(d.real_wallet, 0),
                bonus_wallet = COALESCE(k.bonus_wallet, 0) + COALESCE(d.bonus_wallet, 0),
                wallet_balance = COALESCE(k.wallet_balance, 0) + COALESCE(d.wallet_balance, 0)
              FROM customers d
              WHERE k.id = keeper AND d.id = dup;
              DELETE FROM customers WHERE id = dup;
            END LOOP;
          END LOOP;
        END $$;
        """
    )


def downgrade() -> None:
    pass
