"""Initial household schema. No Notion, chat, token or personal data seeded."""
from alembic import op

revision = 'v051'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
    op.execute("CREATE SCHEMA hub")
    op.execute("GRANT USAGE ON SCHEMA hub TO hub_app")
    op.execute("SET LOCAL search_path = hub, public")
    def table(name, columns):
        op.execute(f"""CREATE TABLE hub.{name} (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            created_at timestamptz NOT NULL DEFAULT now(),
            {columns})""")

    table('member', """
        agent text NOT NULL UNIQUE CHECK (length(btrim(agent))>0),
        active boolean NOT NULL DEFAULT true""")
    table('ingredient', """
        name text NOT NULL UNIQUE CHECK (length(btrim(name))>0),
        unit text NOT NULL CHECK (unit IN ('g','ml','piece','egg')),
        reorder_level numeric(16,3) CHECK (reorder_level>=0),
        staple boolean NOT NULL DEFAULT false,
        UNIQUE(id,unit)""")
    table('ingredient_alias', """
        alias text NOT NULL UNIQUE, ingredient_id uuid NOT NULL REFERENCES ingredient""")
    table('nutrition', """
        ingredient_id uuid NOT NULL REFERENCES ingredient,
        basis numeric(12,3) NOT NULL CHECK (basis>0),
        unit text NOT NULL CHECK (unit IN ('g','ml','piece','egg')),
        source text NOT NULL, measured_on date,
        kcal numeric CHECK (kcal>=0), protein_g numeric CHECK (protein_g>=0),
        fat_g numeric CHECK (fat_g>=0), carbs_g numeric CHECK (carbs_g>=0),
        fibre_g numeric CHECK (fibre_g>=0)""")
    table('recipe', """
        name text NOT NULL, category text, retired boolean NOT NULL DEFAULT false""")
    table('recipe_version', """
        recipe_id uuid NOT NULL REFERENCES recipe, version integer NOT NULL CHECK (version>0),
        servings numeric(8,2) NOT NULL CHECK (servings>0),
        minutes integer CHECK (minutes>=0), suitable_for_lunchbox boolean,
        steps jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(steps)='array'),
        image_ref text, UNIQUE(recipe_id,version)""")
    table('recipe_item', """
        version_id uuid NOT NULL REFERENCES recipe_version,
        ingredient_id uuid NOT NULL, unit text NOT NULL,
        amount numeric(16,3) NOT NULL CHECK (amount>0), note text,
        FOREIGN KEY(ingredient_id,unit) REFERENCES ingredient(id,unit),
        UNIQUE(version_id,ingredient_id)""")
    table('cooking_batch', """
        batch_key text NOT NULL UNIQUE, version_id uuid REFERENCES recipe_version,
        portions numeric(8,2) NOT NULL CHECK (portions>0), cooked_at timestamptz""")
    table('menu_entry', """
        meal_date date NOT NULL, slot text NOT NULL, title text NOT NULL,
        batch_id uuid REFERENCES cooking_batch, version_id uuid REFERENCES recipe_version,
        position integer NOT NULL DEFAULT 0, UNIQUE(meal_date,slot,position)""")
    table('stock_lot', """
        ingredient_id uuid NOT NULL REFERENCES ingredient,
        lot_key text NOT NULL, quantity numeric(16,3) CHECK (quantity>=0),
        counted_at timestamptz, purchased_on date, expires_on date, storage text,
        revision bigint NOT NULL DEFAULT 0, UNIQUE(ingredient_id,lot_key)""")
    table('stock_event', """
        event_key text NOT NULL UNIQUE, lot_id uuid NOT NULL REFERENCES stock_lot,
        actor uuid NOT NULL REFERENCES member, batch_id uuid REFERENCES cooking_batch,
        kind text NOT NULL CHECK(kind IN ('count','received','used','lost','reverse')),
        before_qty numeric(16,3) CHECK (before_qty>=0),
        after_qty numeric(16,3) CHECK (after_qty>=0),
        reverses uuid UNIQUE REFERENCES stock_event,
        CHECK ((kind='reverse')=(reverses IS NOT NULL)),
        CHECK (after_qty IS NOT NULL OR kind='reverse')""")
    op.execute("CREATE UNIQUE INDEX one_batch_use ON stock_event(batch_id,lot_id) WHERE kind='used' AND batch_id IS NOT NULL")
    op.execute("CREATE INDEX lot_history ON stock_event(lot_id,created_at)")
    table('reservation', """
        batch_id uuid NOT NULL REFERENCES cooking_batch,
        ingredient_id uuid NOT NULL REFERENCES ingredient,
        amount numeric(16,3) NOT NULL CHECK (amount>0), released_at timestamptz,
        UNIQUE(batch_id,ingredient_id)""")
    table('preference', """
        member_id uuid NOT NULL UNIQUE REFERENCES member, description text NOT NULL""")
    table('meal', """
        member_id uuid NOT NULL REFERENCES member, meal_date date NOT NULL, slot text NOT NULL,
        batch_id uuid REFERENCES cooking_batch, source text NOT NULL,
        items jsonb NOT NULL CHECK (jsonb_typeof(items)='array'),
        estimates jsonb, revision bigint NOT NULL DEFAULT 1,
        UNIQUE(member_id,meal_date,slot)""")
    table('recipe_rating', """
        member_id uuid NOT NULL REFERENCES member, version_id uuid NOT NULL REFERENCES recipe_version,
        score smallint CHECK (score BETWEEN 1 AND 5), note text,
        UNIQUE(member_id,version_id)""")
    table('purchase', """
        external_key text NOT NULL UNIQUE, supplier text NOT NULL, ordered_at timestamptz""")
    table('purchase_item', """
        purchase_id uuid NOT NULL REFERENCES purchase, ingredient_id uuid NOT NULL REFERENCES ingredient,
        ordered numeric(16,3) NOT NULL CHECK (ordered>0),
        received numeric(16,3) NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND ordered),
        expected_on date, price_fen bigint CHECK (price_fen>=0)""")
    table('ledger', """
        event_key text NOT NULL UNIQUE, purchase_id uuid REFERENCES purchase,
        posted_on date NOT NULL, amount_fen bigint NOT NULL CHECK (amount_fen<>0),
        category text NOT NULL""")
    table('sync_map', """
        source text NOT NULL, external_id text NOT NULL, entity text NOT NULL, local_id uuid NOT NULL,
        source_edited_at timestamptz NOT NULL, content_hash text NOT NULL, deleted_at timestamptz,
        UNIQUE(source,external_id,entity), UNIQUE(source,entity,local_id)""")
    table('sync_checkpoint', """
        source text NOT NULL UNIQUE, watermark timestamptz, cursor_value text""")
    for name in ('meal','preference','recipe_rating'):
        op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
        op.execute(f"""CREATE POLICY own_rows ON {name} TO hub_app
            USING (member_id = nullif(current_setting('hub.member_id',true),'')::uuid)
            WITH CHECK (member_id = nullif(current_setting('hub.member_id',true),'')::uuid)""")
    op.execute("GRANT SELECT ON ALL TABLES IN SCHEMA hub TO hub_app")
    op.execute("""GRANT INSERT, UPDATE ON ingredient,ingredient_alias,nutrition,recipe,
        recipe_version,recipe_item,cooking_batch,menu_entry,stock_lot,reservation,
        preference,meal,recipe_rating,purchase,purchase_item,sync_map,sync_checkpoint TO hub_app""")
    op.execute("GRANT INSERT ON stock_event,ledger TO hub_app")
    op.execute("SET LOCAL search_path = public")


def downgrade():
    raise RuntimeError('Initial migration is forward-only. Restore a verified backup into a new database.')
