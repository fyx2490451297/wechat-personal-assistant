"""Local peer authentication only. Keep migration ownership separate from runtime."""
import os
import re
from alembic import context
from sqlalchemy import create_engine, pool

database = os.environ.get('HUB_DB', 'familyhub')
if not re.fullmatch(r'familyhub(?:_test_[a-f0-9]{12})?', database):
    raise ValueError('Unexpected database target')
engine = create_engine('postgresql+psycopg://hub_owner@/'+database,
                       connect_args={'host':'/var/run/postgresql'}, poolclass=pool.NullPool)
with engine.connect() as connection:
    context.configure(connection=connection, transaction_per_migration=True)
    with context.begin_transaction():
        connection.exec_driver_sql("SELECT pg_advisory_xact_lock(510051)")
        context.run_migrations()
