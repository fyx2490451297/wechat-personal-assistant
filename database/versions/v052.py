"""One-way Notion projections and source evidence."""
from alembic import op

revision = 'v052'
down_revision = 'v051'
branch_labels = None
depends_on = None


def upgrade():
    for ddl in [
        "ALTER TABLE hub.recipe_version ALTER COLUMN servings DROP NOT NULL",
        "ALTER TABLE hub.recipe_version ADD COLUMN source_note text",
        "ALTER TABLE hub.ingredient ADD COLUMN source_note text",
        "ALTER TABLE hub.stock_lot ADD COLUMN counted_on date",
        "ALTER TABLE hub.sync_map ADD COLUMN evidence jsonb",
        """CREATE TABLE hub.menu_recipe (
            menu_id uuid NOT NULL REFERENCES hub.menu_entry,
            version_id uuid NOT NULL REFERENCES hub.recipe_version,
            position integer NOT NULL CHECK(position>=0),
            PRIMARY KEY(menu_id,position))""",
        "GRANT SELECT,INSERT,UPDATE,DELETE ON hub.menu_recipe TO hub_app",
        """CREATE VIEW hub.notion_active AS
            SELECT source,external_id,entity,local_id,source_edited_at,evidence
            FROM hub.sync_map WHERE deleted_at IS NULL""",
        "GRANT SELECT ON hub.notion_active TO hub_app"
    ]:
        op.execute(ddl)


def downgrade():
    raise RuntimeError('Restore the pre-import backup in an isolated database.')
