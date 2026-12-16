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
    print('20 tables, runtime permissions, scoped preferences, transaction reset, stock and batch constraints OK')
