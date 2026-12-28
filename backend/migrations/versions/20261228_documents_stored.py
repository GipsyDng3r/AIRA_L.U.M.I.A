"""fichiers créés par ORIA

Revision ID: 3c1f0a7d52be
Revises: 9ebd6fbdfb96
"""

import sqlalchemy as sa
from alembic import op

revision = "3c1f0a7d52be"
down_revision = "9ebd6fbdfb96"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("stored", sa.Boolean(), server_default=sa.text("false"), nullable=False))


def downgrade() -> None:
    op.drop_column("documents", "stored")
