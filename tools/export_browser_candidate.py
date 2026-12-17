"""Export the #66 development nominee and private reference scores for local browser tests.

Use the worker environment plus onnx and onnxruntime. Put services/worker/src and
packages/storage/src on PYTHONPATH. No browser assets are installed by this command.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from signlab_worker.training.paired_replay import Replay

PRESET = "dense-459"
SEED = 42
RUN = f"{PRESET}-{SEED}-v2"
LABELS = ["hello", "no", "please", "thank you", "yes"]
PLAN_SHA256 = "65b7a7b297473bd8225e3d3ec28f695fcd1654b8a73e9bdcab86894e83db57d1"
TOLERANCE = 1e-4


def _json(value: object) -> bytes:
    return (json.dumps(value, allow_nan=False, indent=2, sort_keys=True) + "\n").encode()


def _require_nominee(report: dict[str, Any], run: dict[str, Any], checkpoint: bytes) -> None:
    """A matching shape or a validation-only win is insufficient for a local trial."""
    family = report["families"][PRESET]
    settings = run["settings"]
    if (
        report["format"] != "signlab-centering-replay-results/1"
        or report["mode"] != "development"
        or report["status"] != "succeeded"
        or report["label_order"] != LABELS
        or family["decision"] != "consider-local-browser-test"
        or family["candidate_seed"] != SEED
        or family["failed_pairs"] != 0
        or run["format"] != "signlab-desktop-run/1"
        or run["status"] != "succeeded"
        or run["label_order"] != LABELS
        or (settings["preset"], settings["seed"], settings["plan"]) != (PRESET, SEED, "v2")
        or run["plan_sha256"] != PLAN_SHA256
        or run["checkpoint"]["file"] != "best.keras"
        or run["checkpoint"]["size_bytes"] != len(checkpoint)
        or run["checkpoint"]["sha256"] != sha256(checkpoint).hexdigest()
        or report["checkpoints"][RUN] != run["checkpoint"]["sha256"]
    ):
        raise ValueError("Expected the reviewed #66 Dense v2 nomination")


def _verify(
    study: Path, selection: Path, replay: Replay, review: Path
) -> tuple[bytes, dict[str, str], dict[str, Any]]:
    from signlab_worker import centering_replay
    from signlab_worker.training.eligibility import _unique_fields, read_bounded
    from signlab_worker.training.inputs import Manifest, _check_split
    from signlab_worker.training.paired import DETECTOR, ReplayReview
    from signlab_worker.training.paired_metrics import RULE, summarize
    from signlab_worker.training.records import Settings, digest, provenance
    from signlab_worker.training.runner import split_order_sha256
    from signlab_worker.training.splits import SplitReceipt

    selection_bytes = read_bounded(selection, 8_000_000)
    report = json.loads(selection_bytes, object_pairs_hook=_unique_fields)
    run_bytes = read_bounded(study / RUN / "run.json", 8_000_000)
    run = json.loads(run_bytes, object_pairs_hook=_unique_fields)
    checkpoint = read_bounded(study / RUN / "best.keras", 4_000_000)
    _require_nominee(report, run, checkpoint)

    review_bytes = read_bounded(review, 8192)
    receipt = ReplayReview.model_validate_json(review_bytes)
    protocol = read_bounded(study / "protocol.json", 1_000_000)
    frozen = json.loads(protocol, object_pairs_hook=_unique_fields)
    projection = read_bounded(study / "inputs/v2.json", 8_000_000)
    inputs = Manifest.model_validate_json(projection)
    _check_split(inputs)
    split = SplitReceipt.verified(
        read_bounded(study / "inputs/split.json", 8_000_000),
        frozen["audit"]["receipt_sha256"],
    )
    split.require_arm(inputs)
    current = provenance(Settings.model_validate(run["settings"]))
    if (
        frozen["format"] != "signlab-centering-study/1"
        or frozen["mode"] != "development"
        or frozen["selection"] != RULE
        or frozen["detector"] != replay.detector
        or frozen["detector_sha256"] != digest(DETECTOR)
        or frozen["label_order"] != LABELS
        or frozen["projections"]["v2"] != sha256(projection).hexdigest()
        or frozen["audit"]["eligible_sha256"] != split_order_sha256(projection)
        or any(run[key] != current[key] for key in ("plan_sha256", "source_sha256", "lock_sha256"))
        or inputs.plan != "signlab-desktop-preprocessing/2"
        or report["protocol_sha256"] != sha256(protocol).hexdigest()
        or report["replay_runner_sha256"] != digest(Path(centering_replay.__file__))
        or report["review_sha256"] != sha256(review_bytes).hexdigest()
        or receipt.diagnostic_sha256 != replay.diagnostic_sha256
        or receipt.sidecar_sha256 != replay.sha256
        or report["replay_sha256"] != replay.sha256
        or replay.purpose != "development"
    ):
        raise ValueError("Changed protocol, projection or reviewed replay")

    # Recheck every checkpoint and recompute validation before applying the original rule.
    truth = [LABELS.index(r.label) for r in inputs.samples if r.partition == "validation"]
    _, checkpoints, validation = centering_replay._verify_grid(study, frozen, truth)
    family = report["families"][PRESET]
    pairs = [{k: v for k, v in row.items() if k != "replay"} for row in family["seeds"]]
    if (
        report["validation_results_sha256"] != validation["validation_results_sha256"]
        or report["checkpoints"] != checkpoints
        or pairs != validation["families"][PRESET]["seeds"]
        or family != summarize(family["seeds"], synthetic=False)
    ):
        raise ValueError("Selection does not follow the frozen comparison")
    source = {
        "runSha256": sha256(run_bytes).hexdigest(),
        "checkpointSha256": checkpoints[RUN],
        "protocolSha256": report["protocol_sha256"],
        "validationSha256": report["validation_results_sha256"],
        "selectionSha256": sha256(selection_bytes).hexdigest(),
        "replaySha256": replay.sha256,
    }
    [nominee] = [row for row in family["seeds"] if row["seed"] == SEED]
    return checkpoint, source, nominee["replay"]["v2"]


def _manifest(model: bytes, source: dict[str, str]) -> bytes:
    return _json(
        {
            "format": "signlab-browser-candidate/1",
            "id": RUN,
            "requiredStreams": ["primary-hand"],
            "recipe": "pos_vel_handscale_smooth_30f_v2",
            "timingPolicy": "signlab-desktop-detection/1",
            "preprocessing": "signlab-desktop-preprocessing/2",
            "planSha256": PLAN_SHA256,
            "input": {"name": "input", "dtype": "float32", "shape": [1, 30, 126]},
            "output": {"name": "probabilities", "dtype": "float32", "shape": [1, 5]},
            "labels": [name.replace(" ", "_") for name in LABELS],
            "decisionPolicy": "first-maximum/1",
            "file": "candidate.onnx",
            "bytes": len(model),
            "sha256": sha256(model).hexdigest(),
            "source": source,
        }
    )


def _compare(expected: list[float], actual: list[float]) -> float:
    for scores in (expected, actual):
        if (
            len(scores) != len(LABELS)
            or not all(0 <= score <= 1 for score in scores)
            or not math.isclose(sum(scores), 1, abs_tol=1e-5)
        ):
            raise ValueError("Invalid probabilities")
    error = max(abs(x - y) for x, y in zip(expected, actual, strict=True))
    if error > TOLERANCE or expected.index(max(expected)) != actual.index(max(actual)):
        raise ValueError("Probability or first-maximum mismatch")
    return error


def _convert(
    checkpoint: bytes, replay: Replay, selected: dict[str, Any]
) -> tuple[bytes, list[dict[str, list[float]]], float]:
    import numpy as np
    import onnxruntime as ort
    from export_desktop_dense import build_model as dense_graph
    from signlab_worker.desktop_preprocessing import preprocess_desktop
    from signlab_worker.training.graphs import build_model
    from signlab_worker.training.paired_replay import _summary

    # Build the reviewed graph ourselves. Load only weights from the verified snapshot.
    model = build_model(PRESET)
    with TemporaryDirectory() as temp:
        snapshot = Path(temp) / "best.keras"
        snapshot.write_bytes(checkpoint)
        model.load_weights(snapshot)
    # Only the stateless graph construction is shared. Never change a historical pin,
    # invoke its checkpoint reader, write its filenames or update the original catalog.
    names = (
        "w0",
        "b0",
        "gamma0",
        "beta0",
        "w1",
        "b1",
        "gamma1",
        "beta1",
        "attention_w",
        "attention_b",
        "out_w",
        "out_b",
    )
    exported = dense_graph(dict(zip(names, model.get_weights(), strict=True)))
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = ort.InferenceSession(exported, options, providers=["CPUExecutionProvider"])
    predictions = []
    clips = []
    maximum = 0.0
    for attempt in replay.attempts:
        for clip in attempt.clips:
            raw = np.asarray(clip.xyz, dtype=np.float32).reshape(-1, 21, 3)
            tensor = preprocess_desktop(raw, version="v2")[None]
            expected = model(tensor, training=False).numpy()
            (actual,) = session.run(["probabilities"], {"input": tensor})
            if expected.shape != (1, 5) or actual.shape != (1, 5):
                raise ValueError("Unexpected output shape")
            row = {"keras": expected[0].tolist(), "onnx": actual[0].tolist()}
            maximum = max(maximum, _compare(row["keras"], row["onnx"]))
            predictions.append(int(expected.argmax()))
            clips.append(row)
    summary, _ = _summary(replay, predictions, [])
    if not clips or any(summary[key] != selected[key] for key in summary if key != "inference_ms"):
        raise ValueError("Replayed decisions differ from #66")
    return exported, clips, maximum


def export(study: Path, selection: Path, replay: Path, review: Path | None, output: Path) -> None:
    from signlab_storage.files import checked, disjoint, private_path, write_record
    from signlab_worker.training.paired_replay import load_replay
    from signlab_worker.training.records import create_directory

    review = review or replay.with_name("review.json")
    output = private_path(checked(output.absolute()))
    for origin in (study, selection.parent, replay.parent, review.parent):
        disjoint(output, origin.resolve())
    if (output / "bundle").exists() or (output / "parity.json").exists():
        raise FileExistsError("Choose a fresh output")
    packet = load_replay(replay)
    checkpoint, source, selected = _verify(study, selection, packet, review)
    model, clips, maximum = _convert(checkpoint, packet, selected)
    manifest = _manifest(model, source)
    pin = sha256(manifest).hexdigest()
    parity = _json(
        {
            "format": "signlab-browser-parity/1",
            "manifestSha256": pin,
            "replaySha256": packet.sha256,
            "absoluteTolerance": TOLERANCE,
            "clips": clips,
        }
    )
    bundle = create_directory(output / "bundle")
    write_record(output / "parity.json", parity)
    write_record(bundle / "candidate.onnx", model)
    write_record(bundle / "manifest.json", manifest)
    print(f"{len(clips)} clips, maximum absolute error {maximum:.3g}, all decisions match.")
    print(f"Private manifest SHA-256 {pin}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    for option in ("study", "selection", "replay", "output"):
        parser.add_argument("--" + option, type=Path, required=True)
    parser.add_argument("--review", type=Path, help="Defaults to review.json beside the replay")
    args = parser.parse_args()
    from signlab_storage import StorageError
    from signlab_worker.training.runner import _configure_cpu

    _configure_cpu(1)
    try:
        export(**vars(args))
    except (OSError, ValueError, KeyError, TypeError, IndexError, RuntimeError, StorageError):
        print("Check the private #66 study, selection, review, replay and output.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
