"""Staff skill tags such as Expert and Other.

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-27
"""

from __future__ import annotations

from alembic import op

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS skill_tags jsonb NOT NULL DEFAULT '[]'::jsonb"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE staff_profiles DROP COLUMN IF EXISTS skill_tags")
