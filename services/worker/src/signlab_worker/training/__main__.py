"""Local development command. Execute in a fresh process for each run."""

import argparse
import signal
import sys
from collections.abc import Callable
from pathlib import Path
from types import FrameType

from .graphs import PRESETS
from .records import Settings
from .runner import Cancelled, _configure_cpu, train


def _cached(args: argparse.Namespace, cancelled: Callable[[], bool]) -> None:
    from signlab_contracts.architectures import parse_architecture
    from signlab_storage import LocalStore, StorageError

    from signlab_worker.features.batch import Projection
    from signlab_worker.features.registration import register_projection

    from .eligibility import read_bounded
    from .inputs import LABELS
    from .registry import Experiment, baseline, preset
    from .runner import train_cached
    from .splits import SplitReceipt

    manifest = args.manifest.absolute()
    receipt = SplitReceipt.verified(read_bounded(args.receipt, 8_000_000), args.split_sha256)
    architecture = (
        preset(args.preset)
        if args.preset is not None
        else parse_architecture(read_bounded(args.architecture, 4096))
    )
    settings = Experiment(
        architecture=architecture,
        features=baseline(),
        label_order=LABELS,
        plan="v2",
        split=args.split,
        receipt_sha256=receipt.sha256,
        dataset_version=args.dataset_version,
        seed=args.seed,
        epochs=args.epochs,
    )
    if any(
        args.output.resolve().is_relative_to(p.resolve()) for p in (manifest.parent, args.store)
    ):
        raise ValueError("Output must be separate from inputs")
    try:
        store = LocalStore(args.store.absolute())
        arm, ids = register_projection(store, source=manifest, split=args.split, receipt=receipt)
        train_cached(
            settings,
            source=Projection(arm, receipt, ids),
            store=store,
            output=args.output,
            cancelled=cancelled,
        )
    except StorageError as error:
        raise ValueError("Unverified feature store") from error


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
    verify = commands.add_parser(
        "verify-architectures",
        allow_abbrev=False,
        help="exercise seven graphs on one synthetic v2 dataset",
    )
    verify.add_argument("--output", type=Path, required=True)
    cached = commands.add_parser(
        "train-cached",
        allow_abbrev=False,
        help="fit one versioned architecture on a reviewed v2 cache",
    )
    for option in ("manifest", "receipt", "store", "output"):
        cached.add_argument(f"--{option}", type=Path, required=True)
    for option in ("split", "split-sha256", "dataset-version"):
        cached.add_argument(f"--{option}", required=True)
    cached.add_argument("--seed", type=int, required=True)
    cached.add_argument("--epochs", type=int, default=30)
    graph = cached.add_mutually_exclusive_group(required=True)
    graph.add_argument("--preset", help="versioned architecture ID")
    graph.add_argument("--architecture", type=Path, help="strict architecture JSON")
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

        _configure_cpu(args.threads if args.command == "train" else 1)
        if args.command in ("verify-architectures", "train-cached"):
            signal.signal(signal.SIGINT, stop)
            signal.signal(signal.SIGTERM, stop)
            if args.command == "train-cached":
                _cached(args, lambda: stopping)
                print("Verified cached inputs and saved a fresh checkpoint.")
                return 0
            from .verification import verify_all

            if not verify_all(args.output, lambda: stopping):
                print(
                    "Unavailable architecture. See run.json for affected families.", file=sys.stderr
                )
                return 1
            print("Verified seven architectures. See the synthetic summary in run.json.")
            return 0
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
    except ImportError:
        print(
            "Training dependencies unavailable. Check the locked environment and Python path.",
            file=sys.stderr,
        )
        return 1
    except (RuntimeError, FloatingPointError):
        print("Training failed. Check the worker environment and run.json.", file=sys.stderr)
        return 1
    print("Training succeeded. Verified best.keras and recorded run.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
