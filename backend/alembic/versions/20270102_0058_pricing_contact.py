"""Let Platform Admin set the public pricing contact channel.

Revision ID: 0058
Revises: 0057
Create Date: 2027-01-02
"""

from __future__ import annotations

from alembic import op

revision = "0058"
down_revision = "0057"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE billing_config ADD COLUMN IF NOT EXISTS sales_whatsapp VARCHAR(20) NOT NULL DEFAULT ''")
    op.execute("ALTER TABLE billing_config ADD COLUMN IF NOT EXISTS sales_email VARCHAR(255) NOT NULL DEFAULT 'hello@keeng.in'")
    op.execute("ALTER TABLE billing_config ADD COLUMN IF NOT EXISTS pricing_cta_mode VARCHAR(16) NOT NULL DEFAULT 'both'")


def downgrade() -> None:
    op.execute("ALTER TABLE billing_config DROP COLUMN IF EXISTS pricing_cta_mode")
    op.execute("ALTER TABLE billing_config DROP COLUMN IF EXISTS sales_email")
    op.execute("ALTER TABLE billing_config DROP COLUMN IF EXISTS sales_whatsapp")
