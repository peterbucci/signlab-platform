"""Assemble reviewed exports beside their private Y4M files. Python 3.10+.

From the repo root, substitute absolute paths outside the checkout:
    python -B tools/combine_sessions.py v1 OUT.sessions.private.json A.sessions.private.json

Append further input paths in the desired replay order.

Only an authorized evaluator should combine sealed exports. Put
`--evaluation-against DEV.sessions.private.json` before the version to check
signer and source separation against the development set before publication.
Exits 0 and 1 both save a new manifest. Exit 1 means coverage is incomplete.
"""

import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

if __package__:
    from . import check_sessions as check
else:
    import check_sessions as check


def manifest_path(name: str, *, output: bool = False) -> Path:
    path = Path(name).absolute()
    check.require(
        not path.anchor.startswith("\\\\")
        and ":" not in path.name
        and path.name.endswith(".sessions.private.json"),
        "manifest_path",
    )
    folder = path.parent.resolve(strict=True)
    check.require(
        folder == path.parent and folder.is_dir() and not folder.is_relative_to(check.ROOT),
        "manifest_path",
    )
    check.require(not path.is_symlink(), "manifest_path")
    if output:
        check.require(not path.exists(), "output_exists")
    else:
        check.require(path.is_file() and path.resolve(strict=True) == path, "manifest_path")
    return path


def combine(args: list[str]) -> dict[str, Any]:
    development = None
    if args[:1] == ["--evaluation-against"]:
        check.require(len(args) >= 5, "arguments")
        development = manifest_path(args[1])
        args = args[2:]
    check.require(len(args) >= 3 and not args[0].startswith("--"), "arguments")
    version = check.token(args[0])
    output = manifest_path(args[1], output=True)
    sessions = []
    for item in args[2:]:
        path = manifest_path(item)
        # Media references are relative to their original manifest. Moving a
        # row to a different directory could silently select another video.
        check.require(path.parent == output.parent, "manifest_directory")
        data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=check.unique_fields)
        check.fields(data, "format version sessions")
        check.require(data["format"] == "signlab-sessions/1", "version")
        check.token(data["version"])
        check.require(isinstance(data["sessions"], list) and bool(data["sessions"]), "sessions")
        sessions.extend(data["sessions"])

    # Use the same auditor as replay. It checks all approvals and split
    # boundaries before opening any media, then reads each Y4M just once.
    manifest = {"format": "signlab-sessions/1", "version": version, "sessions": sessions}
    staged = tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=output.parent, delete=False
    )
    pending = Path(staged.name)
    try:
        with staged:
            json.dump(manifest, staged, allow_nan=False, indent=2)
            staged.write("\n")
        report = check.audit(development, pending) if development else check.audit(pending)
        # Avoid a check-then-replace race. Windows rename fails on an existing
        # destination. On POSIX a hard link gives the same no-clobber guarantee.
        if os.name == "nt":
            pending.rename(output)
        else:
            os.link(pending, output)
        return report
    finally:
        pending.unlink(missing_ok=True)


def main(args: list[str]) -> int:
    try:
        report = combine(args)
    except check.InvalidSession as error:
        print(json.dumps({"error": str(error)}))
        return 2
    except (OSError, ValueError, RuntimeError):
        print(json.dumps({"error": "combine_failed"}))
        return 2
    print(json.dumps(report, sort_keys=True))
    for split in ("development", "evaluation"):
        if report[split] is not None and not report[split]["coverageMet"]:
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
