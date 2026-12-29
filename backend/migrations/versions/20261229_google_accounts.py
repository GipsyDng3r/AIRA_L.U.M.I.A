"""compte Google : lecture des mails et de l'agenda

Revision ID: 7a41c9e2b650
Revises: 3c1f0a7d52be
"""

import sqlalchemy as sa
from alembic import op

revision = "7a41c9e2b650"
down_revision = "3c1f0a7d52be"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "google_accounts",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("client_id", sa.String(300), nullable=False),
        sa.Column("encrypted_secret", sa.Text(), nullable=False),
        sa.Column("encrypted_token", sa.Text(), nullable=True),
        sa.Column("email", sa.String(320), nullable=False, server_default=""),
        sa.Column("scopes", sa.Text(), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("google_accounts")
