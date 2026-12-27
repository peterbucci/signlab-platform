"""The local dispatcher can only call queue functions. No raw table privileges."""

import os
from typing import Any, Literal
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from .catalog import Database
from .records import StorageError

Operation = Literal[
    "job_status",
    "job_submit",
    "job_cancel",
    "job_claim",
    "job_exchange",
    "job_report",
    "job_feed",
    "job_recent",
    "studio_register",
    "studio_save",
    "studio_sources",
    "studio_experiments",
    "studio_revisions",
    "studio_rename",
    "studio_submit",
    "studio_finish",
    "prepare_recipe",
    "prepare_list",
    "prepare_submit",
    "prepare_finish",
    "studio_model",
    "studio_model_save",
    "fit_submit",
    "fit_claim",
    "fit_input",
    "fit_history",
    "fit_record",
    "fit_finish",
    "score_source",
    "score_submit",
    "score_finish",
    "score_history",
]


def grant_dispatch(db: Database, password: str) -> None:
    if not password:
        raise StorageError("missing_dispatch_secret")
    if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='signlab_dispatch'").fetchone():
        db.execute(
            sql.SQL("CREATE ROLE signlab_dispatch LOGIN PASSWORD {}").format(sql.Literal(password))
        )
    db.execute("GRANT USAGE ON SCHEMA public TO signlab_dispatch")
    db.execute("""
        GRANT EXECUTE ON FUNCTION job_submit(text,jsonb), job_status(uuid), job_cancel(uuid),
            job_claim(), job_exchange(uuid,uuid,text,text,integer),
            job_feed(uuid,bigint), job_report(uuid,uuid,integer,integer), job_recent(),
            studio_register(text,jsonb), studio_save(uuid,uuid,text,uuid,text[],uuid,uuid),
            studio_sources(), studio_experiments(), studio_revisions(),
            studio_rename(uuid,text,text), studio_submit(uuid,text),
            studio_finish(uuid,uuid,text,integer,jsonb,integer[]),
            prepare_recipe(uuid,uuid),prepare_list(uuid),prepare_submit(uuid,text,jsonb,jsonb,jsonb),
            prepare_finish(uuid,uuid,text,integer,jsonb,text),
            studio_model(uuid), studio_model_save(uuid,uuid,integer,text,jsonb),
            fit_submit(uuid,uuid,jsonb), fit_claim(), fit_input(uuid,uuid), fit_history(uuid),
            fit_record(uuid,uuid,jsonb), fit_finish(uuid,uuid,text,integer,jsonb),
            score_source(uuid,uuid), score_submit(uuid,uuid,jsonb), score_history(uuid),
            score_finish(uuid,uuid,text,integer,jsonb)
            TO signlab_dispatch
    """)


def call(name: Operation, *args: object) -> dict[str, Any] | None:
    query = sql.SQL("SELECT public.{}({})").format(
        sql.Identifier(name), sql.SQL(",").join(sql.Placeholder() for _ in args)
    )
    with psycopg.connect(
        user="signlab_dispatch",
        password=os.environ["SIGNLAB_DISPATCH_PASSWORD"],
        connect_timeout=3,
        options="-c statement_timeout=4000",
    ) as db:
        row = db.execute(query, args).fetchone()
        return dict(row[0]) if row and row[0] is not None else None


def submit(key: str, request: dict[str, Any]) -> dict[str, Any] | None:
    return call("job_submit", key, Jsonb(request))


def exchange(
    job_id: UUID, token: str, action: str, digest: str | None = None, size: int | None = None
) -> dict[str, Any] | None:
    return call("job_exchange", job_id, UUID(token), action, digest, size)
