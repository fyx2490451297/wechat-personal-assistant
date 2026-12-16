"""Keep quantity provenance with each shared recipe version."""
from alembic import op

revision = 'v058'
down_revision = 'v054'
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE hub.recipe_version ADD COLUMN provenance jsonb")


def downgrade():
    raise RuntimeError('Restore an isolated pre-upgrade backup.')
