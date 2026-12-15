"""Local development command. Execute in a fresh process for each run."""

import argparse
import signal
import sys
from pathlib import Path
from types import FrameType

from .graphs import PRESETS
from .records import Settings
from .runner import Cancelled, train


def _read_local(root: Path, artifact_id: str) -> bytes:
    from .inputs import MAX_ARTIFACT_BYTES

    path = root / f"{artifact_id}.npy"
    if (
        path.is_symlink()
        or path.is_junction()
        or not path.is_file()
        or path.resolve().parent != root
    ):
        raise ValueError("Invalid landmark reference")
    with path.open("rb") as handle:
        return handle.read(MAX_ARTIFACT_BYTES + 1)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="command", required=True)
    example = commands.add_parser("example", help="create synthetic inputs", allow_abbrev=False)
    run = commands.add_parser("train", help="train one desktop preset", allow_abbrev=False)
    for command in (example, run):
        command.add_argument("--plan", required=True, choices=("v1", "v2"))
        command.add_argument("--output", type=Path, required=True, help="new private directory")
    run.add_argument("--manifest", required=True, type=Path)
    run.add_argument("--split", required=True)
    run.add_argument("--preset", required=True, choices=PRESETS)
    run.add_argument("--seed", required=True, type=int)
    run.add_argument("--threads", type=int, default=1)
    run.add_argument("--epochs", type=int, default=30)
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
        manifest = args.manifest.resolve()
        train(
            settings,
            manifest=manifest,
            read=lambda key: _read_local(manifest.parent, key),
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
