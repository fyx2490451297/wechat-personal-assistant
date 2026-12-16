"""Keep reference foods separate from mutable Notion stock identities."""
from alembic import op

revision = 'v053'
down_revision = 'v052'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        ALTER TABLE hub.ingredient ADD COLUMN restock_target numeric(16,3)
            CHECK (restock_target >= 0 AND restock_target <> 'NaN');
        CREATE TABLE hub.food_release (
            release text PRIMARY KEY,
            source_url text NOT NULL,
            details_sha256 text NOT NULL CHECK(details_sha256 ~ '^[0-9a-f]{64}$'),
            profiles_sha256 text NOT NULL CHECK(profiles_sha256 ~ '^[0-9a-f]{64}$'),
            loaded_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE hub.food_reference (
            release text REFERENCES hub.food_release,
            food_key text NOT NULL,
            description text NOT NULL,
            category text NOT NULL,
            edible_part text,
            excluded_part text,
            derivation text NOT NULL,
            sampling_details text,
            energy_kj numeric CHECK (energy_kj BETWEEN 0 AND 10000),
            protein_g numeric CHECK (protein_g BETWEEN 0 AND 100),
            fat_g numeric CHECK (fat_g BETWEEN 0 AND 100),
            available_carbs_g numeric CHECK (available_carbs_g BETWEEN 0 AND 100),
            fibre_g numeric CHECK (fibre_g BETWEEN 0 AND 100),
            sodium_mg numeric CHECK (sodium_mg BETWEEN 0 AND 100000),
            PRIMARY KEY(release,food_key)
        );
        CREATE TABLE hub.food_name (
            name text PRIMARY KEY CHECK(name=btrim(name) AND name<>''),
            release text NOT NULL,
            food_key text NOT NULL,
            canonical boolean NOT NULL,
            FOREIGN KEY(release,food_key) REFERENCES hub.food_reference
        );
        CREATE UNIQUE INDEX food_one_name ON hub.food_name(release,food_key) WHERE canonical;
        CREATE VIEW hub.food_catalog AS
            SELECT n.name AS standard_name, r.*, 100 AS basis, 'g'::text AS unit,
                   round(energy_kj/4.184, 3) AS kcal, s.source_url
            FROM hub.food_reference r JOIN hub.food_release s USING(release)
            LEFT JOIN hub.food_name n ON n.release=r.release AND n.food_key=r.food_key AND n.canonical;
        CREATE FUNCTION hub.food_unit(amount numeric, unit_name text)
        RETURNS TABLE(quantity numeric, unit text) LANGUAGE sql IMMUTABLE STRICT AS $$
            SELECT amount*factor, base_unit FROM (VALUES
                ('克','g',1),('g','g',1),('公斤','g',1000),('千克','g',1000),('kg','g',1000),
                ('ml','ml',1),('毫升','ml',1),('升','ml',1000),('l','ml',1000),
                ('枚','egg',1),('egg','egg',1),('个','piece',1),('piece','piece',1)
            ) u(label,base_unit,factor)
            WHERE label=lower(btrim(unit_name)) AND amount>=0 AND amount<'Infinity'::numeric
        $$;
        REVOKE ALL ON FUNCTION hub.food_unit(numeric,text) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION hub.food_unit(numeric,text) TO hub_app;
        CREATE VIEW hub.stock_food AS
            SELECT i.id AS ingredient_id,i.name,i.unit AS stock_unit,c.*
            FROM hub.ingredient i
            LEFT JOIN hub.food_name n ON n.name=i.name
            LEFT JOIN hub.food_catalog c USING(release,food_key);
        CREATE FUNCTION hub.food_for_weight(food text, edible_grams numeric)
        RETURNS TABLE(standard_name text,release text,food_key text,kcal numeric,
                      protein_g numeric,fat_g numeric,available_carbs_g numeric,
                      fibre_g numeric,sodium_mg numeric)
        LANGUAGE sql STABLE STRICT AS $$
            SELECT c.standard_name,c.release,c.food_key,round(c.energy_kj*edible_grams/418.4,3),
                   c.protein_g*edible_grams/100,c.fat_g*edible_grams/100,
                   c.available_carbs_g*edible_grams/100,c.fibre_g*edible_grams/100,
                   c.sodium_mg*edible_grams/100
            FROM hub.food_name n JOIN hub.food_catalog c USING(release,food_key)
            WHERE n.name=btrim(food) AND edible_grams>=0 AND edible_grams<'Infinity'::numeric
        $$;
        REVOKE ALL ON FUNCTION hub.food_for_weight(text,numeric) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION hub.food_for_weight(text,numeric) TO hub_app;
        GRANT SELECT ON hub.food_release,hub.food_reference,hub.food_name,
            hub.food_catalog,hub.stock_food TO hub_app;
    """)


def downgrade():
    raise RuntimeError('Restore a verified pre-upgrade backup in isolation.')
