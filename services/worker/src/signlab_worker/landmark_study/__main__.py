"""Build, freeze, fit and report the authorized landmark study offline."""

import argparse
import sys
from pathlib import Path

from signlab_worker.training.runner import _configure_cpu


def main(argv: list[str] | None = None) -> int:
    from .cache import build
    from .protocol import freeze
    from .runner import report, run

    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("build", "freeze", "run", "report"):
        command = commands.add_parser(name, allow_abbrev=False)
        command.add_argument("--study", required=True, type=Path)
        command.add_argument("--manifest", required=True, type=Path)
        if name == "build":
            command.add_argument("--root", type=Path, required=True)
            command.add_argument("--receipt", type=Path, required=True)
            command.add_argument("--split-sha256", required=True)
        elif name == "freeze":
            command.add_argument("--cache-sha256", required=True)
        else:
            command.add_argument("--protocol-sha256", required=True)
    args = parser.parse_args(argv)
    try:
        study = args.study.absolute()
        if args.command == "build":
            print(build(args.root, args.manifest, args.receipt, args.split_sha256, study))
        elif args.command == "freeze":
            print(freeze(study, args.manifest, args.cache_sha256))
        else:
            action = run if args.command == "run" else report
            action(study, args.manifest, args.protocol_sha256)
    except Exception:  # noqa: BLE001 - suppress paths and per-example information.
        print(
            f"Landmark study {args.command} failed. Check the pins and study files.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    _configure_cpu(2)
    sys.exit(main())
