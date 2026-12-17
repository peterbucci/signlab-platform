"""Local extraction CLI. Process registered development recordings or generated examples."""

import argparse
import json
import sys
from pathlib import Path
from typing import Literal

from signlab_storage import LocalStore, Source, StorageError
from signlab_storage.files import checked, private_path

from .audit import EXPECTED, Clip, Inventory, audit, parse_inventory
from .batch import run_batch
from .pipeline import KINDS, Task
from .runtime import TASK_LOCK, MediaPipeTask, decode, decoder_identity, synthetic_video
from .streams import Kind


def _example(path: Path) -> None:
    root = private_path(path)
    root.mkdir(mode=0o700, parents=True, exist_ok=False)
    source = root / "examples"
    source.mkdir(mode=0o700)
    store = LocalStore(root / "store")
    files = []
    for i in range(len(EXPECTED)):
        name = f"generated-{i}.mp4"
        (source / name).write_bytes(synthetic_video(tint=i))
        files.append(
            Source(
                name,
                "recording",
                origin="synthetic",
                permission_id="generated",
                permitted_uses=("extraction",),
            )
        )
    store.approve("examples", source)
    registered = store.register("examples", files)
    rows = tuple(
        Clip(
            recording_id=row.artifact.id,
            label=label,
            signer_id="synthetic",
            session_id="generated",
            permission_id="generated",
            authorized=True,
        )
        for label, row in zip(EXPECTED, registered, strict=True)
    )
    spec = Inventory(
        format="signlab-extraction-inventory/1",
        purpose="synthetic",
        review_id="synthetic-example",
        clips=rows,
    )
    (root / "inventory.json").write_bytes(spec.model_dump_json(indent=2).encode())


def _models(root: Path, selection: str) -> dict[Kind, bytes]:
    paths = {"hands": "hand_landmarker.task", "pose": "pose_landmarker_lite.task"}
    if root.is_symlink() or root.is_junction():
        raise ValueError("Linked model root")
    result = {}
    for kind in KINDS:
        if selection in (kind, "both"):
            path = checked(root.resolve() / paths[kind])
            if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
                raise ValueError("Invalid local task")
            result[kind] = path.read_bytes()
    return result


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    example = commands.add_parser("example", help="register five generated MP4s in a new directory")
    example.add_argument("--output", required=True, type=Path)
    for action in ("audit", "sample", "extract"):
        sub = commands.add_parser(action, allow_abbrev=False)
        sub.add_argument("--store", required=True, type=Path)
        sub.add_argument("--inventory", required=True, type=Path)
        if action != "audit":
            sub.add_argument(
                "--models", type=Path, default=TASK_LOCK.parents[3] / "artifacts/mediapipe"
            )
            sub.add_argument("--streams", choices=("hands", "pose", "both"), default="both")
        if action == "sample":
            sub.add_argument("--per-sign", type=int, default=1)
        if action == "extract":
            sub.add_argument("--sample-version", required=True)
    return parser


def main() -> int:
    args = _parser().parse_args()
    try:
        if args.action == "example":
            _example(args.output)
            print("Generated five synthetic MP4s and a private inventory.")
            return 0
        store = LocalStore(args.store)
        with checked(private_path(args.inventory)).open("rb") as handle:
            inventory = parse_inventory(handle.read(8_000_001))
        review = audit(store, inventory)
        if args.action == "audit":
            print(json.dumps(review.report(), allow_nan=False))
            return 0

        models = _models(args.models, args.streams)

        def factory() -> dict[Kind, Task]:
            return {kind: MediaPipeTask(kind, raw) for kind, raw in models.items()}

        phase: Literal["sample", "extract"] = args.action
        batch = run_batch(
            store,
            review,
            factory,
            decoder=decode,
            decoder_spec=decoder_identity(),
            phase=phase,
            per_sign=getattr(args, "per_sign", 1),
            sample_version=getattr(args, "sample_version", None),
        )
        print(json.dumps({"version": batch.version, "report": batch.report}, allow_nan=False))
        return 0 if batch.version else 1
    except KeyboardInterrupt:
        print("Extraction interrupted. Retry to reuse verified streams.", file=sys.stderr)
        return 130
    except FileExistsError:
        print("Choose a new private example directory.", file=sys.stderr)
    except StorageError as error:
        print(f"Private storage check failed ({error.code}).", file=sys.stderr)
    except (OSError, ValueError, ImportError, RuntimeError, EOFError, OverflowError):
        print(
            "Check the private inventory, sample version, dependencies and requested model files.",
            file=sys.stderr,
        )
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
