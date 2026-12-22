"""PostgreSQL metadata helpers. No files are opened by read queries."""

import hashlib
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, UUID, uuid5

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from .records import StorageError, digest

MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"
Database = psycopg.Connection[tuple[Any, ...]]


def migrate(db: Database, directory: Path = MIGRATIONS) -> int:
    """Apply an append-only, contiguous migration history under one transaction lock."""
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(191903)")
        db.execute("""
            CREATE TABLE IF NOT EXISTS catalog_migration (
                version integer PRIMARY KEY, filename text NOT NULL, sha256 text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        known = db.execute(
            "SELECT version, filename, sha256 FROM catalog_migration ORDER BY version"
        ).fetchall()
        scripts = sorted(directory.glob("*.sql"))
        if not scripts or len(known) > len(scripts):
            raise StorageError("missing_migration")
        for version, path in enumerate(scripts, 1):
            body = path.read_text(encoding="utf-8")
            key = (version, path.name, hashlib.sha256(body.encode()).hexdigest())
            if not path.name.startswith(f"{version:03d}_"):
                raise StorageError("migration_gap")
            if version <= len(known):
                if known[version - 1] != key:
                    raise StorageError("migration_changed")
                continue
            db.execute(sql.SQL(body))
            db.execute(
                "INSERT INTO catalog_migration (version,filename,sha256) VALUES (%s,%s,%s)", key
            )
        return len(scripts) - len(known)


def grant_reader(db: Database, password: str) -> None:
    """Provision a dedicated local login. No grants on raw configuration or source tables."""
    if not password:
        raise StorageError("missing_reader_secret")
    if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='signlab_reader'").fetchone():
        db.execute(
            sql.SQL("CREATE ROLE signlab_reader LOGIN PASSWORD {}").format(sql.Literal(password))
        )
    db.execute("GRANT USAGE ON SCHEMA public TO signlab_reader")
    db.execute("""
        GRANT SELECT ON run_summary, artifact_summary, dataset_summary, reviewed_report,
            run_evidence, catalog_migration TO signlab_reader
    """)


def identity(kind: str, key: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"signlab/{kind}/{key}")


def ensure(db: Database, table: str, **fields: object) -> bool:
    """Insert only. A conflict is a replay only if every supplied field still agrees."""
    names = [sql.Identifier(name) for name in fields]
    values = tuple(fields.values())
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT DO NOTHING").format(
        sql.Identifier(table),
        sql.SQL(",").join(names),
        sql.SQL(",").join(sql.Placeholder() for _ in fields),
    )
    if db.execute(query, values).rowcount == 1:
        return True
    match = sql.SQL(" AND ").join(
        sql.SQL("{} IS NOT DISTINCT FROM %s").format(name) for name in names
    )
    if not db.execute(
        sql.SQL("SELECT 1 FROM {} WHERE {}").format(sql.Identifier(table), match), values
    ).fetchone():
        raise StorageError("catalog_conflict")
    return False


def import_archive(db: Database, archive: dict[str, Any], expected_sha256: str) -> int:
    """Only accept the reviewed projection. Never interpret a source status as a command."""
    if digest(archive) != expected_sha256:
        raise StorageError("unverified_archive")
    inserted = 0
    with db.transaction():
        for row in archive["records"]:
            config = row["configuration"]
            settings = config.get("global_settings") or {}
            record = row["record_id"]
            sweep = settings.get("sweep_id")
            group = "archive/" + (f"sweep/{sweep}" if sweep else f"record/{record}")
            experiment = identity("experiment", group)
            revision = identity("revision", group)
            ensure(db, "experiment", id=experiment, display_name=sweep or record)
            ensure(db, "experiment_revision", id=revision, experiment_id=experiment, revision=1)
            sweep_id = None
            if sweep:
                sweep_id = identity("sweep", group)
                ensure(db, "sweep", id=sweep_id, revision_id=revision, display_name=sweep)
            sha = digest(config)
            configuration = identity("configuration", sha)
            ensure(db, "model_configuration", id=configuration, sha256=sha, settings=Jsonb(config))
            inserted += ensure(
                db,
                "training_run",
                id=identity("archive", record),
                origin="archive",
                revision_id=revision,
                sweep_id=sweep_id,
                configuration_id=configuration,
                display_name=row["run_name"],
                model_key=row["model_key"],
                seed=settings.get("seed"),
                record_id=record,
                source_run_id=row["source_run_id"],
                status=row["status"],
                source_revision=archive["source_commit"],
                source_sha256=digest(row),
                source_availability=row["model_availability"],
                started_at=row["started_at"],
                finished_at=row["finished_at"],
                metrics=Jsonb(row["metrics"]),
                validity=Jsonb(row["validity"]),
            )
        if db.execute("SELECT count(*) FROM training_run WHERE origin='archive'").fetchone() != (
            len(archive["records"]),
        ):
            raise StorageError("archive_mismatch")
    return inserted
