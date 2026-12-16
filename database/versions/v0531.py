"""Separate reported CHO from available carbohydrates."""
from alembic import op

revision = 'v0531'
down_revision = 'v053'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE hub.food_page (
            release text NOT NULL,
            food_key text NOT NULL,
            url text NOT NULL UNIQUE,
            values_sha256 text NOT NULL CHECK(values_sha256 ~ '^[0-9a-f]{64}$'),
            reported_cho_g numeric CHECK(reported_cho_g BETWEEN 0 AND 100),
            raw_fields jsonb NOT NULL,
            PRIMARY KEY(release,food_key),
            FOREIGN KEY(release,food_key) REFERENCES hub.food_reference
        );
        CREATE VIEW hub.food_lookup AS
            SELECT n.name, c.*, coalesce(p.url,c.source_url) AS detail_url,
                   p.reported_cho_g
            FROM hub.food_name n JOIN hub.food_catalog c USING(release,food_key)
            LEFT JOIN hub.food_page p USING(release,food_key);
        GRANT SELECT ON hub.food_page,hub.food_lookup TO hub_app;
    """)


def downgrade():
    raise RuntimeError('Restore a verified pre-upgrade backup in isolation.')
