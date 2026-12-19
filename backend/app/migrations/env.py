from alembic import context

from app import models  # noqa: F401  (registers tables on Base.metadata)
from app.database import Base, engine

target_metadata = Base.metadata


def run_migrations_online() -> None:
    # Reuse a connection handed in by init_db_with_retry, else open one from the app engine (CLI use).
    connection = context.config.attributes.get("connection")
    if connection is not None:
        _run(connection)
        return
    with engine.begin() as conn:
        _run(conn)


def _run(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        render_as_batch=connection.dialect.name == "sqlite",  # SQLite needs batch mode for ALTER
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


run_migrations_online()
