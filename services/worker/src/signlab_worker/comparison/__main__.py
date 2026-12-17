"""Local commands for a frozen architecture comparison."""

import argparse
import sys
from pathlib import Path

from signlab_worker.training.runner import _configure_cpu


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, help_text in (
        ("freeze", "Verify and register the development protocol before training"),
        ("run", "Fit missing cells sequentially, preserving all prior attempts"),
        ("report", "Verify the grid and write validation results before optional replay"),
    ):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("--study", type=Path, required=True)
        command.add_argument("--store", type=Path, required=True)
        if name == "freeze":
            command.add_argument("--split", required=True)
            command.add_argument("--receipt", type=Path, required=True)
            command.add_argument("--split-sha256", required=True)
        else:
            command.add_argument("--protocol-sha256", required=True)
        if name != "run":
            command.add_argument("--manifest", type=Path, required=name == "freeze")
            command.add_argument("--review", type=Path)
    args = parser.parse_args(argv)
    if args.command == "report" and bool(args.review) != bool(args.manifest):
        parser.error("Diagnostic replay requires both --review and --manifest")

    from signlab_storage import LocalStore

    from .fit import run_all
    from .protocol import freeze
    from .report import report

    try:
        store = LocalStore(args.store)
        if args.command == "freeze":
            print(
                freeze(
                    args.study,
                    store,
                    args.manifest,
                    args.split,
                    args.receipt,
                    args.split_sha256,
                    args.review,
                )
            )
        elif args.command == "run":
            run_all(args.study, store, args.protocol_sha256)
        else:
            report(
                args.study, store, args.protocol_sha256, review=args.review, manifest=args.manifest
            )
            print("Verified comparison saved in the private study directory.")
    except Exception:  # noqa: BLE001 - never print raw input exceptions.
        print(
            f"Comparison {args.command} failed. Check input pins and private run records.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    _configure_cpu(2)
    sys.exit(main())
