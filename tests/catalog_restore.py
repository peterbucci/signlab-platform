"""Compare every application table in the restarted volume with a fresh restore."""

import os

import psycopg
from psycopg import sql
from signlab_storage.catalog import migrate

if os.environ.get("SIGNLAB_CATALOG_CHECK") != "synthetic":
    raise SystemExit("Only run through tools/studio.py check")


def contents(db):
    assert migrate(db) == 0
    result = {}
    for (table,) in db.execute("SELECT tablename FROM pg_tables WHERE schemaname='public'"):
        result[table] = db.execute(
            sql.SQL("SELECT to_jsonb(t)::text FROM {} AS t ORDER BY 1").format(
                sql.Identifier(table)
            )
        ).fetchall()
    assert len(result["training_run"]) == 465
    assert len(result["camera_session"]) == 2 and len(result["evaluation"]) == 2
    assert len(result["artifact"]) == 4 and len(result["preprocessing_input"]) == 1
    assert not result["execution_job"]
    return result


with psycopg.connect() as live, psycopg.connect(dbname="catalog_restore") as restored:
    before = contents(live)
    assert before == contents(restored)
    print(f"Verified {len(before)} tables after restart and pg_restore with no artifact mounts.")
