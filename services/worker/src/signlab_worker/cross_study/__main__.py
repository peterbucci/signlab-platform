"""Run a matched model and input study on private cached clips."""

import argparse
import sys
from pathlib import Path

from signlab_worker.training.runner import _configure_cpu


def main(argv: list[str] | None = None) -> int:
    from .protocol import freeze
    from .runner import report, run

    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("command", choices=("freeze", "run", "report"))
    for name in ("study", "cache", "manifest"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--protocol-sha256")
    args = parser.parse_args(argv)
    if (args.command == "freeze") != (args.protocol_sha256 is None):
        parser.error("Supply --protocol-sha256 only for run and report")
    try:
        paths = (args.study.absolute(), args.cache.absolute(), args.manifest.absolute())
        if args.command == "freeze":
            print(freeze(*paths))
        else:
            action = run if args.command == "run" else report
            action(*paths, args.protocol_sha256)
    except Exception:  # noqa: BLE001 - private paths must stay out of console logs
        print(f"Cross study {args.command} failed. Check pins and receipts.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    _configure_cpu(2)
    sys.exit(main())
