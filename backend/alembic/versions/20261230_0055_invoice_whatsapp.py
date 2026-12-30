"""Store WhatsApp invoice PDFs, message ids, and delivery status.

Revision ID: 0055
Revises: 0054
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0055"
down_revision = "0054"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS invoice_whatsapp (
            id uuid PRIMARY KEY,
            invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
            salon_id uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
            pdf_bytes bytea,
            pdf_filename varchar(80),
            status varchar(20) NOT NULL DEFAULT 'idle',
            provider_message_id varchar(120),
            whatsapp_message_id uuid REFERENCES whatsapp_messages(id) ON DELETE SET NULL,
            sent_at timestamptz,
            error text,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_whatsapp_invoice ON invoice_whatsapp (invoice_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS invoice_whatsapp")
