"""Family-owned recipe versions, weighed components and member drafts."""
from alembic import op

revision = 'v054'
down_revision = 'v0531'
branch_labels = depends_on = None


def upgrade():
    op.execute("""
        ALTER TABLE hub.recipe ADD COLUMN family_owned boolean NOT NULL DEFAULT false;
        CREATE UNIQUE INDEX family_recipe_name ON hub.recipe(name) WHERE family_owned;
        ALTER TABLE hub.recipe_version ADD COLUMN author uuid REFERENCES hub.member;
        ALTER TABLE hub.recipe_version ADD COLUMN tags text;
        CREATE TABLE hub.recipe_component (
            version_id uuid REFERENCES hub.recipe_version,
            position smallint NOT NULL CHECK(position>=0),
            label text NOT NULL,
            quantity numeric(12,3) NOT NULL CHECK(quantity>0),
            unit text NOT NULL CHECK(unit IN ('g','ml','egg','piece')),
            edible_g numeric(12,3) CHECK(edible_g>0),
            release text, food_key text,
            FOREIGN KEY(release,food_key) REFERENCES hub.food_reference MATCH FULL,
            PRIMARY KEY(version_id,position)
        );
        CREATE TABLE hub.recipe_draft (
            member_id uuid REFERENCES hub.member,
            mid text NOT NULL,
            code text NOT NULL,
            body jsonb NOT NULL,
            expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
            saved uuid REFERENCES hub.recipe_version,
            PRIMARY KEY(member_id,mid), UNIQUE(member_id,code)
        );
        ALTER TABLE hub.recipe_draft ENABLE ROW LEVEL SECURITY;
        CREATE POLICY own_draft ON hub.recipe_draft TO hub_app
            USING(member_id=nullif(current_setting('hub.member_id',true),'')::uuid)
            WITH CHECK(member_id=nullif(current_setting('hub.member_id',true),'')::uuid);
        GRANT INSERT(agent) ON hub.member TO hub_app;
        GRANT SELECT,INSERT ON hub.recipe_component TO hub_app;
        GRANT SELECT,INSERT,UPDATE,DELETE ON hub.recipe_draft TO hub_app;
    """)


def downgrade():
    raise RuntimeError('Restore an isolated pre-upgrade backup.')
