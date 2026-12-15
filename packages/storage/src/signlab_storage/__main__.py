"""Local operator CLI. Never print request contents, locations or native exceptions."""

import argparse
import hashlib
import json
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Never

from . import Clip, DatasetSpec, LocalStore, Source, StorageError, link, lookup, publish
from .files import private_path
from .records import check_id


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> Never:
        # argparse normally echoes bad paths or unrecognized user input.
        raise StorageError("invalid_arguments")


def _completed_file(path: Path, expected_sha256: str) -> Iterator[bytes]:
    checksum = hashlib.sha256()
    with private_path(path).open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            checksum.update(chunk)
            yield chunk
    if checksum.hexdigest() != expected_sha256:
        raise StorageError("changed")


def _run(argv: list[str] | None) -> object:
    parser = Parser(prog="signlab_storage")
    parser.add_argument("--output", type=Path, required=True, help="Private storage directory")
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("approve", "remap"):
        root = commands.add_parser(command)
        root.add_argument("alias")
        root.add_argument("directory", type=Path)
    register = commands.add_parser("register")
    register.add_argument("alias")
    register.add_argument("request", type=Path, help="Private JSON array of sources")
    register.add_argument("--dry-run", action="store_true")
    commands.add_parser("verify").add_argument("artifact_id")
    for command in ("lookup", "publish"):
        dataset = commands.add_parser(command)
        dataset.add_argument("request", type=Path, help="Private JSON dataset specification")
        if command == "publish":
            dataset.add_argument("processed", type=Path, help="Completed private output")
            dataset.add_argument("--sha256", required=True, help="Expected output digest")
    attach = commands.add_parser("link")
    attach.add_argument("version")
    attach.add_argument("experiment_id")
    attach.add_argument("--model-id")
    args = parser.parse_args(argv)
    store = LocalStore(args.output)
    if args.command == "approve":
        store.approve(args.alias, args.directory)
    elif args.command == "remap":
        store.remap(args.alias, args.directory)
    elif args.command == "verify":
        store.verify(args.artifact_id)
    elif args.command == "link":
        return {
            "link": link(
                store, args.version, experiment_id=args.experiment_id, model_id=args.model_id
            )
        }
    else:
        request = json.loads(private_path(args.request).read_bytes())
        if args.command == "register":
            rows = store.register(
                args.alias, [Source(**row) for row in request], dry_run=args.dry_run
            )
            return [{"id": row.artifact.id, "status": row.status} for row in rows]
        spec = DatasetSpec(clips=tuple(Clip(**clip) for clip in request.pop("clips")), **request)
        if args.command == "lookup":
            result = lookup(store, spec)
            if result is None:
                return {"status": "miss"}
        else:
            check_id(args.sha256)
            result = publish(store, spec, _completed_file(args.processed, args.sha256))
            if result.output.sha256 != args.sha256:
                raise StorageError("conflict")
        return {"version": result.version, "output_id": result.output.id}
    return {"status": "ok"}


def main(argv: list[str] | None = None) -> int:
    try:
        print(json.dumps(_run(argv)))
        return 0
    except StorageError as error:
        code = error.code
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, AttributeError):
        code = "invalid_request"
    print(json.dumps({"error": code}), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
