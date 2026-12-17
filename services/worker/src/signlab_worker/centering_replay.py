"""Score a new, reviewed guided session with a completed #66 validation grid."""

import argparse
import hashlib
import json
import sys
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from typing import Any
from zipfile import BadZipFile

from .training import paired
from .training.eligibility import _unique_fields, read_bounded
from .training.graphs import PRESETS
from .training.inputs import LABELS, Manifest
from .training.paired_metrics import SEEDS, summarize
from .training.paired_replay import Replay, compare_replay, evaluate_replay, load_replay
from .training.records import Settings, create_directory, digest
from .training.runner import _configure_cpu
from .training.splits import SplitReceipt


def _job(setting: Settings) -> str:
    return f"{setting.preset}-{setting.seed}-{setting.plan}"


def _verify_grid(
    study: Path,
    frozen: dict[str, Any],
    truth: list[int],
) -> tuple[list[Settings], dict[str, str], dict[str, Any]]:
    """Check every pair before doing inference, including the validation-only decisions."""
    grid = [Settings.model_validate(raw) for raw in frozen["runs"]]
    if len(grid) != len(PRESETS) * len(SEEDS) * 2:
        raise ValueError("Incomplete training grid")
    hashes = {}
    families: dict[str, list[dict[str, Any]]] = {name: [] for name in PRESETS}
    for start in range(0, len(grid), 2):
        pair = grid[start : start + 2]
        by_plan: dict[str, Settings] = {s.plan: s for s in pair}
        metrics = paired._measure(study, by_plan, truth, frozen, None)
        families[pair[0].preset].append({"seed": pair[0].seed, "status": "succeeded", **metrics})
        for setting in pair:
            checkpoint = paired._verified_checkpoint(study, setting, frozen)
            if "replay" in checkpoint:
                raise ValueError("Expected a validation-only fit")
            hashes[_job(setting)] = checkpoint["sha256"]
    expected: dict[str, Any] = {
        "format": "signlab-centering-results/1",
        "mode": "development",
        "protocol_sha256": digest(study / "protocol.json"),
        "label_order": list(LABELS),
        "status": "succeeded",
        "families": {k: summarize(rows, synthetic=False) for k, rows in families.items()},
    }
    original = read_bounded(study / "results.json", 8_000_000)
    if json.loads(original, object_pairs_hook=_unique_fields) != expected:
        raise ValueError("Validation study differs from verified runs")
    expected["validation_results_sha256"] = hashlib.sha256(original).hexdigest()
    return grid, hashes, expected


def _score(
    study: Path, setting: Settings, checkpoint_hash: str, replay: Replay
) -> dict[str, object]:
    import keras

    # Bind the bytes Keras reloads to the digest verified before the first prediction.
    with TemporaryDirectory() as directory:
        snapshot = Path(directory) / "best.keras"
        copyfile(study / _job(setting) / "best.keras", snapshot)
        if digest(snapshot) != checkpoint_hash:
            raise ValueError("Checkpoint changed during replay")
        keras.backend.clear_session()
        model = keras.saving.load_model(snapshot, compile=False, safe_mode=True)
        return evaluate_replay(replay, model, setting.plan, lambda: None)


def rescore(
    *,
    study: Path,
    manifest: Path,
    split: str,
    replay: Path,
    replay_review: Path,
    output: Path,
) -> None:
    """Preserve the original validation study and its decisions in place."""
    if output.exists():
        raise FileExistsError("Output already exists")
    for source in (study, manifest.parent, replay.parent, replay_review.parent):
        if output.resolve().is_relative_to(source.resolve()):
            raise ValueError("Output must be separate from the study and inputs")

    saved = json.loads(
        read_bounded(study / "protocol.json", 1_000_000), object_pairs_hook=_unique_fields
    )
    receipt = SplitReceipt.verified(
        read_bounded(study / "inputs/split.json", 8_000_000),
        saved.get("audit", {}).get("receipt_sha256", ""),
    )
    packet = load_replay(replay)
    if packet.purpose != "development":
        raise ValueError("A reviewed development replay is required")
    review_hash = hashlib.sha256(read_bounded(replay_review, 8192)).hexdigest()
    with TemporaryDirectory() as directory:
        # Reuse the original permission, group independence and environment checks.
        check = Path(directory) / "audit"
        paired.compare(
            manifest,
            split=split,
            output=check,
            replay_path=replay,
            replay_review=replay_review,
            audit_only=True,
            receipt=receipt,
        )
        protocol = check / "protocol.json"
        frozen = json.loads(protocol.read_bytes())
        if (
            frozen["mode"] != "development"
            or frozen["replay_sha256"] != packet.sha256
            or frozen["review_sha256"] != review_hash
        ):
            raise ValueError("Replay review changed")
        # Only these fields may differ from a completed validation-only protocol.
        frozen["replay_sha256"] = frozen["review_sha256"] = None
        paired._save(protocol, frozen)
        for name in (
            "protocol.json",
            "inputs/v1.json",
            "inputs/v2.json",
            "v2-recipe.json",
        ):
            if digest(check / name) != digest(study / name):
                raise ValueError("Study does not match the audit")
        inputs = Manifest.model_validate_json((check / "inputs/v1.json").read_bytes())
        truth = [LABELS.index(r.label) for r in inputs.samples if r.partition == "validation"]

    grid, hashes, report = _verify_grid(study, frozen, truth)
    report.update(
        format="signlab-centering-replay-results/1",
        replay_runner_sha256=digest(Path(__file__)),
        replay_sha256=packet.sha256,
        review_sha256=review_hash,
        checkpoints=hashes,
    )
    for start in range(0, len(grid), 2):
        pair = grid[start : start + 2]
        scores = {s.plan: _score(study, s, hashes[_job(s)], packet) for s in pair}
        preset = pair[0].preset
        rows = report["families"][preset]["seeds"]
        row = next(item for item in rows if item["seed"] == pair[0].seed)
        row["replay"] = compare_replay(packet, preset, scores["v1"], scores["v2"])
    report["families"] = {
        preset: summarize(family["seeds"], synthetic=False)
        for preset, family in report["families"].items()
    }
    paired._save(create_directory(output) / "results.json", report)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    for option in ("study", "manifest", "replay", "replay-review", "output"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    parser.add_argument("--split", required=True)
    args = parser.parse_args()
    _configure_cpu(1)
    try:
        rescore(**vars(args))
    except KeyboardInterrupt:
        return 130
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        IndexError,
        EOFError,
        OverflowError,
        BadZipFile,
    ):
        print(
            "Check the frozen validation study, review, replay and private output.", file=sys.stderr
        )
        return 2
    except (ImportError, RuntimeError, FloatingPointError):
        print("Replay failed. Check the worker environment.", file=sys.stderr)
        return 1
    print("Replay complete. See the new private results.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
