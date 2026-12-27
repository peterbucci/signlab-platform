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
    assert len(result["training_run"]) == 467
    assert len(result["camera_session"]) == 2 and len(result["evaluation"]) == 2
    assert len(result["artifact"]) == 10 and len(result["preprocessing_input"]) == 1
    assert len(result["execution_job"]) == 11
    assert db.execute("SELECT count(*) FROM training_run WHERE origin='archive'").fetchone() == (
        464,
    )
    assert db.execute(
        "SELECT count(*) FROM artifact WHERE origin='synthetic' AND kind='report'"
    ).fetchone() == (6,)
    assert db.execute("""
        SELECT r.seed, r.status, count(a.id), count(DISTINCT r.configuration_id)
        FROM training_run r JOIN attempt a ON a.run_id=r.id
        WHERE r.model_key='synthetic' AND r.seed IS NOT NULL GROUP BY r.seed,r.status ORDER BY r.seed
    """).fetchall() == [(7, "succeeded", 2, 1), (8, "succeeded", 1, 1)]
    assert db.execute("""
        SELECT e.seq, e.kind, e.status FROM job_event e JOIN execution_job j ON j.id=e.job_id
        WHERE j.request_key='race' ORDER BY e.seq
    """).fetchall() == [
        (1, "submitted", "queued"),
        (2, "claimed", "running"),
        (3, "expired", "queued"),
        (4, "claimed", "running"),
        (5, "succeeded", "succeeded"),
    ]
    assert db.execute("""
        SELECT count(*) FROM job_attempt WHERE ended_at IS NULL
    """).fetchone() == (0,)
    return result


with psycopg.connect() as live, psycopg.connect(dbname="catalog_restore") as restored:
    before = contents(live)
    assert before == contents(restored)
    print(f"Verified {len(before)} tables after restart and pg_restore with no artifact mounts.")
