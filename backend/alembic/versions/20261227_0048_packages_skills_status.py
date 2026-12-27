"""Package services, appointment close audit, and status history.

Revision ID: 0048
Revises: 0047
Create Date: 2026-12-27
"""

from __future__ import annotations

from alembic import op

revision = "0048"
down_revision = "0047"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS package_services (
            id uuid PRIMARY KEY,
            package_id uuid NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
            service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_package_services_pkg_svc ON package_services (package_id, service_id)"
    )
    op.execute(
        """
        INSERT INTO package_services (id, package_id, service_id)
        SELECT gen_random_uuid(), id, service_id
        FROM packages
        WHERE service_id IS NOT NULL
        ON CONFLICT DO NOTHING
        """
    )
    op.execute("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_by_id uuid REFERENCES users(id) ON DELETE SET NULL")
    op.execute("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS closed_at timestamptz")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS appointment_status_events (
            id uuid PRIMARY KEY,
            appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
            from_status varchar(20) NOT NULL,
            to_status varchar(20) NOT NULL,
            actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_appointment_status_events_appt ON appointment_status_events (appointment_id, created_at)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS appointment_status_events")
    op.execute("ALTER TABLE appointments DROP COLUMN IF EXISTS closed_at")
    op.execute("ALTER TABLE appointments DROP COLUMN IF EXISTS closed_by_id")
    op.execute("DROP TABLE IF EXISTS package_services")
