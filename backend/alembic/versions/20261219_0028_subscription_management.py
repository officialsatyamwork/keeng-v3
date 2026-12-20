"""Subscription status, payment history, and expiry reminder tracking.

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "billing_config",
        sa.Column("reminder_days", JSONB(), nullable=False, server_default=sa.text("'[7, 3, 1, 0]'::jsonb")),
    )
    op.add_column(
        "billing_config",
        sa.Column("reminder_after_expiry_days", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "billing_config",
        sa.Column("paid_period_days", sa.Integer(), nullable=False, server_default="365"),
    )

    op.add_column("tenant_subscriptions", sa.Column("status", sa.String(length=20), nullable=False, server_default="trial"))
    op.add_column(
        "tenant_subscriptions",
        sa.Column("trial_activated", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("tenant_subscriptions", sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tenant_subscriptions", sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tenant_subscriptions", sa.Column("suspended_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tenant_subscriptions", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))

    op.execute(
        sa.text(
            """
            UPDATE tenant_subscriptions
            SET
                starts_at = CASE WHEN prepaid THEN COALESCE(prepaid_at, created_at) ELSE trial_started_at END,
                expires_at = CASE
                    WHEN prepaid THEN COALESCE(prepaid_at, created_at) + INTERVAL '365 days'
                    ELSE trial_expires_at
                END,
                status = CASE
                    WHEN prepaid THEN 'active'
                    WHEN trial_expires_at > NOW() THEN 'trial'
                    ELSE 'expired'
                END
            """
        )
    )

    op.create_table(
        "platform_payments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="paid"),
        sa.Column("note", sa.String(length=240), nullable=True),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_platform_payments_tenant_id", "platform_payments", ["tenant_id"])
    op.create_index("ix_platform_payments_tenant_created", "platform_payments", ["tenant_id", "created_at"])

    op.create_table(
        "subscription_reminders",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("offset_days", sa.Integer(), nullable=False),
        sa.Column("period_end", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_subscription_reminders_tenant_id", "subscription_reminders", ["tenant_id"])
    op.create_index(
        "uq_subscription_reminders_period",
        "subscription_reminders",
        ["tenant_id", "kind", "offset_days", "period_end"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_subscription_reminders_period", table_name="subscription_reminders")
    op.drop_index("ix_subscription_reminders_tenant_id", table_name="subscription_reminders")
    op.drop_table("subscription_reminders")
    op.drop_index("ix_platform_payments_tenant_created", table_name="platform_payments")
    op.drop_index("ix_platform_payments_tenant_id", table_name="platform_payments")
    op.drop_table("platform_payments")
    op.drop_column("tenant_subscriptions", "cancelled_at")
    op.drop_column("tenant_subscriptions", "suspended_at")
    op.drop_column("tenant_subscriptions", "expires_at")
    op.drop_column("tenant_subscriptions", "starts_at")
    op.drop_column("tenant_subscriptions", "trial_activated")
    op.drop_column("tenant_subscriptions", "status")
    op.drop_column("billing_config", "paid_period_days")
    op.drop_column("billing_config", "reminder_after_expiry_days")
    op.drop_column("billing_config", "reminder_days")
