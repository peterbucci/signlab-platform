"""Local development command. Execute in a fresh process for each run."""

import argparse
import signal
import sys
from pathlib import Path
from types import FrameType

from .graphs import PRESETS
from .records import Settings
from .runner import Cancelled, _configure_cpu, train


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="command", required=True)
    example = commands.add_parser("example", help="create synthetic inputs", allow_abbrev=False)
    run = commands.add_parser("train", help="train one desktop preset", allow_abbrev=False)
    for command in (example, run):
        command.add_argument("--plan", required=True, choices=("v1", "v2"))
        command.add_argument("--output", type=Path, required=True, help="new private directory")
    run.add_argument("--manifest", required=True, type=Path)
    run.add_argument("--artifacts", type=Path, help="directory of approved hand observations")
    run.add_argument("--split", required=True)
    run.add_argument("--preset", required=True, choices=PRESETS)
    run.add_argument("--seed", required=True, type=int)
    run.add_argument("--threads", type=int, default=1)
    run.add_argument("--epochs", type=int, default=30)
    pair = commands.add_parser(
        "compare", help="run a frozen v1-live / v2 study", allow_abbrev=False
    )
    pair.add_argument("--manifest", required=True, type=Path)
    pair.add_argument("--split", required=True)
    pair.add_argument("--output", required=True, type=Path)
    pair.add_argument("--replay", type=Path, help="private development replay from #64")
    pair.add_argument("--replay-review", type=Path, help="independent replay group receipt")
    for command in (pair, run):
        command.add_argument(
            "--receipt", type=Path, help="private split.json from compare --audit-only"
        )
        command.add_argument("--split-sha256", help="SHA-256 of the reviewed split.json")
    pair.add_argument(
        "--audit-only", action="store_true", help="verify and freeze inputs without fitting"
    )
    args = parser.parse_args()
    stopping = False

    def stop(signum: int, frame: FrameType | None) -> None:
        nonlocal stopping
        stopping = True

    try:
        if args.command == "example":
            from .example import write_example

            write_example(args.output, args.plan)
            print("Synthetic manifest created.")
            return 0

        _configure_cpu(1 if args.command == "compare" else args.threads)
        from .eligibility import read_bounded, read_local
        from .splits import SplitReceipt

        if (args.receipt is None) != (args.split_sha256 is None):
            raise ValueError("Receipt and digest required together")
        receipt = None
        if args.receipt is not None:
            receipt = SplitReceipt.verified(
                read_bounded(args.receipt, 8_000_000), args.split_sha256
            )
        if args.command == "compare":
            from .paired import compare

            complete = compare(
                args.manifest,
                split=args.split,
                output=args.output,
                replay_path=args.replay,
                replay_review=args.replay_review,
                audit_only=args.audit_only,
                receipt=receipt,
            )
            if not complete:
                print("Paired study incomplete. Check private run records.", file=sys.stderr)
                return 1
            if args.audit_only:
                print("Audit complete. See protocol.json. No models trained.")
            else:
                print(
                    "Paired fits complete. See private results.json for evidence and limitations."
                )
            return 0

        settings = Settings(
            preset=args.preset,
            plan=args.plan,
            split=args.split,
            seed=args.seed,
            threads=args.threads,
            epochs=args.epochs,
        )
        signal.signal(signal.SIGINT, stop)
        signal.signal(signal.SIGTERM, stop)
        manifest = args.manifest.absolute()
        artifacts = args.artifacts or manifest.parent
        if args.output.resolve().is_relative_to(artifacts.resolve()):
            raise ValueError("Output would modify the artifact directory")
        train(
            settings,
            manifest=manifest,
            read=lambda key: read_local(artifacts, key),
            receipt=receipt,
            output=args.output,
            cancelled=lambda: stopping,
        )
    except (Cancelled, KeyboardInterrupt):
        print("Training cancelled.", file=sys.stderr)
        return 130
    except FileExistsError:
        print("Output exists. Choose a new private directory.", file=sys.stderr)
        return 2
    except (OSError, ValueError, EOFError, OverflowError):
        print(
            "Check settings, manifest, inputs and private output. See run.json if created.",
            file=sys.stderr,
        )
        return 2
    except (RuntimeError, ImportError, FloatingPointError):
        print("Training failed. Check the worker environment and run.json.", file=sys.stderr)
        return 1
    print("Training succeeded. Verified best.keras and recorded run.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
