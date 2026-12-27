"""Owner-only, transactional catalog administration. Run with python -m tools.catalog."""

import hashlib
import json
import os
import sys
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb
from signlab_storage.catalog import (
    Database,
    ensure,
    grant_reader,
    identity,
    import_archive,
    migrate,
)
from signlab_storage.jobs import grant_dispatch
from signlab_storage.lineage import index_version
from signlab_storage.records import StorageError

from tools import experiments, verify_archive

RESOURCES = Path(__file__).resolve().parents[1] / "apps/studio/resources"
REVIEWED = {
    "summary": "d5a6075d270dab3ab11ac3f6194a43db4be00f95d64de4e579192e16fc671b8f",
    "landmarks": "ddb791d1e13d7ee7015b6327654edb28702b2fa779f849919002ebb600a0d5fe",
    "grid": "7a6c4b7b80adf33c4af15a78f2f25bcc5405f22b0fbe91226cd98c1795d5e596",
}


def bootstrap(db: Database) -> int:
    migrate(db)
    grant_reader(db, os.environ["SIGNLAB_READER_PASSWORD"])
    grant_dispatch(db, os.environ["SIGNLAB_DISPATCH_PASSWORD"])
    archive = experiments.load()
    verify_archive.verify(archive, json.loads(verify_archive.REFERENCE.read_bytes()))
    added = import_archive(db, archive, experiments.PAYLOAD_HASH)
    for name, expected in REVIEWED.items():
        raw = (RESOURCES / f"{name}.json").read_bytes().replace(b"\r\n", b"\n")
        report = json.loads(raw)
        if hashlib.sha256(raw).hexdigest() != expected or report["scope"] != "development-only":
            raise StorageError("unreviewed_report")
        ensure(
            db,
            "reviewed_report",
            id=identity("report", expected),
            name=name,
            format=report["format"],
            sha256=expected,
            scope=report["scope"],
            summary=Jsonb(report),
        )
    return added


if __name__ == "__main__":
    try:
        with psycopg.connect(connect_timeout=5) as connection:
            if sys.argv[1:] == ["index"]:
                index_version(connection, json.load(sys.stdin))
                message = "Verified dataset metadata indexed"
            elif not sys.argv[1:]:
                message = f"Archive verified. Inserted {bootstrap(connection)} of 464 runs."
            else:
                raise SystemExit("Unknown catalog command")
        print(message)
    except (StorageError, psycopg.Error, ValueError, OSError, KeyError, TypeError) as error:
        # Do not leak connection strings, offending rows, paths or participant metadata.
        code = error.code if isinstance(error, StorageError) else type(error).__name__
        if isinstance(error, psycopg.Error):
            code += f" ({error.sqlstate})"
        raise SystemExit(f"Catalog transaction aborted — {code}") from None
