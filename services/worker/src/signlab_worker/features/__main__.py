"""Preview or materialize a private, reviewed feature recipe without fitting a model."""

import argparse
import json
import sys
from pathlib import Path

from pydantic import TypeAdapter
from signlab_contracts.features import FeaturePlan, parse_plan
from signlab_contracts.presets import presets
from signlab_storage import LocalStore, StorageError
from signlab_storage.feature_cache import verify_landmarks

from signlab_worker.training.eligibility import read_bounded
from signlab_worker.training.inputs import _observations
from signlab_worker.training.splits import SplitReceipt

from .batch import Projection, build
from .preview import preview_raw, preview_streams
from .registration import register_projection


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    preview = commands.add_parser(
        "preview", allow_abbrev=False, help="inspect an eligible projection"
    )
    batch = commands.add_parser("build", allow_abbrev=False, help="materialize an eligible split")
    streams = commands.add_parser(
        "preview-streams", allow_abbrev=False, help="inspect a registered stream pair"
    )
    for command in (preview, batch, streams):
        command.add_argument("--store", type=Path, required=True)
        recipe = command.add_mutually_exclusive_group(required=True)
        recipe.add_argument("--preset", choices=tuple(presets()))
        recipe.add_argument("--plan", type=Path, help="recipe exported by Studio")
    for command in (preview, batch):
        command.add_argument("--manifest", type=Path, required=True)
        command.add_argument("--split", required=True)
        command.add_argument("--receipt", type=Path, required=True)
        command.add_argument("--split-sha256", required=True)
        command.add_argument(
            "--streams",
            type=Path,
            help="ordered registered stream IDs, one array per eligible clip",
        )
    preview.add_argument("--index", type=int, default=0, help="zero-based eligible row")
    streams.add_argument("--hands-id", required=True)
    streams.add_argument("--pose-id")
    streams.add_argument("--count", type=int, default=1)
    args = parser.parse_args(argv)

    try:
        plan: FeaturePlan = (
            presets()[args.preset] if args.preset else parse_plan(read_bounded(args.plan, 128_000))
        )
        store = LocalStore(args.store.absolute())
        if args.action == "preview-streams":
            print(
                preview_streams(
                    store, plan, args.hands_id, args.pose_id, count=args.count
                ).model_dump_json()
            )
            return 0
        receipt = SplitReceipt.verified(read_bounded(args.receipt, 8_000_000), args.split_sha256)
        manifest, keys = register_projection(
            store, source=args.manifest.absolute(), split=args.split, receipt=receipt
        )
        pairs: tuple[tuple[str, ...], ...] = ()
        if args.streams:
            pairs = TypeAdapter(tuple[tuple[str, ...], ...]).validate_json(
                read_bounded(args.streams, 8_000_000), strict=True
            )
            if len(pairs) != len(keys) or any(len(pair) != len(plan.streams) for pair in pairs):
                raise ValueError("Incomplete stream mapping")
        source = Projection(manifest, receipt, keys, pairs)
        if args.action == "preview":
            if not 0 <= args.index < len(keys):
                raise ValueError("Invalid eligible row")
            if pairs:
                pair = pairs[args.index]
                row = manifest.samples[args.index]
                raw = verify_landmarks(store, keys[args.index])
                for key in pair:
                    stream = verify_landmarks(store, key)
                    if stream.extraction_version != row.artifact_id or stream.origin != raw.origin:
                        raise ValueError("Unrelated landmark stream")
                sample = preview_streams(
                    store,
                    plan,
                    pair[0],
                    pair[1] if len(pair) == 2 else None,
                    count=len(keys),
                    expected_raw=_observations(store.read(raw.id), row.sha256),
                )
            else:
                sample = preview_raw(store, plan, keys[args.index], count=len(keys))
            print(sample.model_dump_json())
            return 0
        result = build(store, plan, source)
        print(
            json.dumps(
                {
                    "version": result.dataset.version,
                    "cache_hit": result.cache_hit,
                    "plan_sha256": plan.sha256,
                    "shape": plan.shape,
                    "eligible": len(keys),
                    "excluded": len(receipt.members) - len(keys),
                    "bytes": result.dataset.output.size_bytes,
                }
            )
        )
        return 0
    except (OSError, ValueError, EOFError, StorageError, OverflowError, RecursionError) as error:
        code = error.code if isinstance(error, StorageError) else "invalid_input"
        print(
            f"Feature job failed ({code}). Check recipe, permissions, split and inputs.",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
