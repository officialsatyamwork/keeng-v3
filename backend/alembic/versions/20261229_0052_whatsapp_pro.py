"""Add WhatsApp as a Pro/Business feature flag.

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        INSERT INTO features (key, label, group_key, description, sort_order)
        VALUES ('whatsapp', 'WhatsApp', 'business', 'Booking confirmation and WhatsApp messages', 135)
        ON CONFLICT (key) DO UPDATE SET
            label = EXCLUDED.label,
            group_key = EXCLUDED.group_key,
            description = EXCLUDED.description,
            sort_order = EXCLUDED.sort_order
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM tenant_feature_flags WHERE feature_key = 'whatsapp'")
    op.execute("DELETE FROM features WHERE key = 'whatsapp'")
