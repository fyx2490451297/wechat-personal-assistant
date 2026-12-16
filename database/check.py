"""Exercise constraints on disposable databases only."""
import re
import sys
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError, ProgrammingError

db = sys.argv[1]
if not re.fullmatch('familyhub_test_[a-f0-9]{12}',db):
    raise ValueError('Expected isolated test database')
engine=create_engine('postgresql+psycopg://hub_app@/'+db,connect_args={'host':'/var/run/postgresql'})
with engine.connect() as c:
    def run(sql, **params):
        return c.execute(text(sql),params)

    def reject(sql, code, **params):
        try:
            with c.begin_nested():
                run(sql,**params)
        except (IntegrityError,ProgrammingError) as err:
            if err.orig.sqlstate!=code:
                raise
        else:
            raise AssertionError('Unexpected permission or constraint bypass')

    assert run("SELECT current_database()").scalar_one()==db
    assert run("SELECT count(*) FROM information_schema.tables WHERE table_schema='hub'").scalar_one()>=20
    reject("UPDATE hub.food_reference SET protein_g=0 WHERE false",'42501')
    reject("DELETE FROM hub.food_name WHERE false",'42501')
    assert run("SELECT * FROM hub.food_unit(0.5,'公斤')").one()==(500,'g')
    assert run("SELECT * FROM hub.food_unit(2,'枚')").one()==(2,'egg')
    assert run("SELECT * FROM hub.food_unit(1,'L')").one()==(1000,'ml')
    assert not run("SELECT * FROM hub.food_unit(1,'勺')").all()
    if run("SELECT count(*) FROM hub.food_release WHERE release='FSANZ AFCD 3'").scalar_one():
        assert run("SELECT count(*) FROM hub.food_catalog WHERE release='FSANZ AFCD 3'").scalar_one()==1584
        def food(name, grams):
            return run("SELECT * FROM hub.food_for_weight(:name,:grams)",name=name,grams=grams).one_or_none()
        assert food('番茄',100)==food('西红柿',100)
        assert food('鸡蛋',100).food_key=='F003729'
        assert food('鸡蛋',100).protein_g==2*food('鸡蛋',50).protein_g
        assert food('鸡蛋',100)!=food('白煮鸡蛋',100)
        assert food('食用油',100) is None and food('坚果',100) is None
        assert food('鸡蛋',None) is None and food('鸡蛋',-1) is None
        assert run("SELECT count(*) FROM hub.stock_food").scalar_one()==run("SELECT count(*) FROM hub.ingredient").scalar_one()
    reject("UPDATE hub.food_page SET reported_cho_g=0 WHERE false",'42501')
    if run("SELECT count(*) FROM hub.food_page").scalar_one():
        assert run("SELECT count(*) FROM hub.food_page").scalar_one()==61
        assert run("SELECT count(*) FROM hub.food_lookup").scalar_one()==298
        assert food('土豆',100)==food('洋芋',100)
        assert food('大米',100).food_key=='CN280'
        assert food('鲜香菇',100).food_key!=food('干香菇',100).food_key
        assert food('木耳',100) is None and food('香菇',100) is None
        assert food('鸡爪',100).available_carbs_g is None
        assert food('鸡爪',100).fibre_g is None
        assert run("SELECT reported_cho_g=2.7 FROM hub.food_lookup WHERE name='鸡爪'").scalar_one()
        assert run("SELECT reported_cho_g IS NULL FROM hub.food_lookup WHERE name='草鱼'").scalar_one()
        assert food('生抽',100).fibre_g is None
    reject("CREATE TABLE hub.blocked(id int)",'42501')
    reject("UPDATE hub.stock_event SET kind='lost' WHERE false",'42501')
    assert run('SELECT count(*) FROM hub.preference').scalar_one()==0
    members=run("SELECT id FROM hub.member WHERE agent LIKE 'test-%' ORDER BY created_at DESC LIMIT 2").scalars().all()
    assert len(members)==2
    labels=set()
    for member in members:
        run("SELECT set_config('hub.member_id',:id,true)",id=str(member))
        labels.add(run('SELECT description FROM hub.preference').scalar_one())
    assert labels=={'alpha','beta'}
    reject("INSERT INTO hub.meal(member_id,meal_date,slot,source,items) VALUES (:m,current_date,'test','test','[]')",
           '42501',m=members[0])
    ingredient=run("INSERT INTO hub.ingredient(name,unit) VALUES ('fixture-'||gen_random_uuid(),'g') RETURNING id").scalar_one()
    lot=run("INSERT INTO hub.stock_lot(ingredient_id,lot_key) VALUES (:id,'test') RETURNING id",id=ingredient).scalar_one()
    assert run("SELECT quantity FROM hub.stock_lot WHERE id=:id",id=lot).scalar_one() is None
    run('UPDATE hub.stock_lot SET quantity=0 WHERE id=:id',id=lot)
    reject('UPDATE hub.stock_lot SET quantity=-1 WHERE id=:id','23514',id=lot)
    batch=run("INSERT INTO hub.cooking_batch(batch_key,portions) VALUES (gen_random_uuid()::text,3) RETURNING id").scalar_one()
    event="""INSERT INTO hub.stock_event(event_key,lot_id,actor,batch_id,kind,before_qty,after_qty)
             VALUES (gen_random_uuid()::text,:lot,:actor,:batch,'used',1,0)"""
    run(event,lot=lot,actor=members[0],batch=batch)
    reject(event,'23505',lot=lot,actor=members[1],batch=batch)
    c.rollback()
    assert run('SELECT count(*) FROM hub.preference').scalar_one()==0
    print('catalog, tables, runtime permissions, scoped preferences, transaction reset, stock and batch constraints OK')
