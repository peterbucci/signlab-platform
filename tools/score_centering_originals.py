"""Score the pinned desktop ONNX exports on the audited PopSign validation rows.

Use the worker environment with onnxruntime (tested with 1.29.0). Add
services/worker/src and packages/storage/src to PYTHONPATH, then pass --study
with the private directory containing input/manifest.json and audit/protocol.json.
This supplementary reference has no independent replay or model selection role.
"""

from __future__ import annotations

import argparse
import json
import sys
from hashlib import sha256
from pathlib import Path

import numpy as np
import onnxruntime as ort
from signlab_storage import StorageError
from signlab_storage.files import checked, private_path, write_record
from signlab_worker.desktop_preprocessing import FloatArray
from signlab_worker.training.eligibility import (
    _unique_fields,
    audit,
    read_bounded,
    read_local,
)
from signlab_worker.training.inputs import LABELS, Manifest, prepare
from signlab_worker.training.paired_replay import _originals
from signlab_worker.training.records import ROOT, Settings, provenance
from signlab_worker.training.runner import split_order_sha256

SPLIT = "popsign-signer-v1"


def _score(model: bytes, features: FloatArray, truth: list[int]) -> dict[str, object]:
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])
    predictions = []
    matrix = np.zeros((len(LABELS), len(LABELS)), dtype=np.int64)
    for row, label in zip(features, truth, strict=True):
        (probabilities,) = session.run(["probabilities"], {"input": row[None]})
        if (
            probabilities.shape != (1, len(LABELS))
            or not np.isfinite(probabilities).all()
            or np.any(probabilities < 0)
            or np.any(probabilities > 1)
            or not np.isclose(probabilities.sum(), 1, atol=1e-5)
        ):
            raise ValueError("Invalid desktop probabilities")
        guess = int(np.argmax(probabilities[0]))  # First maximum in the app's label order.
        predictions.append(guess)
        matrix[label, guess] += 1
    correct = int(matrix.trace())
    return {
        "checkpoint_sha256": sha256(model).hexdigest(),
        "count": len(truth),
        "correct": correct,
        "accuracy": correct / len(truth),
        "recall": dict(zip(LABELS, (matrix.diagonal() / matrix.sum(axis=1)).tolist(), strict=True)),
        "confusion": matrix.tolist(),
        "validation_predictions": predictions,
    }


def score(study: Path, exports: Path) -> dict[str, dict[str, object]]:
    study = private_path(checked(study.absolute()))
    source = checked(study / "input")
    audit_dir = checked(study / "audit")
    protocol = read_bounded(audit_dir / "protocol.json", 1_000_000)
    frozen = json.loads(protocol, object_pairs_hook=_unique_fields)
    projection = read_bounded(checked(audit_dir / "inputs") / "v1.json", 8_000_000)
    reviewed = audit(source / "manifest.json", split=SPLIT)
    current = provenance(Settings(preset="dense-459", plan="v1", split=SPLIT, seed=42))
    if (
        frozen["format"] != "signlab-centering-study/1"
        or frozen["mode"] != reviewed.mode
        or reviewed.mode != "development"
        or reviewed.v1.format != "signlab-desktop-popsign/1"
        or frozen["audit"] != reviewed.receipt
        or read_bounded(audit_dir / "inputs/split.json", 8_000_000) != reviewed.split.canonical()
        or frozen["label_order"] != list(LABELS)
        or frozen["projections"]["v1"] != sha256(projection).hexdigest()
        or split_order_sha256(projection) != reviewed.receipt["eligible_sha256"]
        or Manifest.model_validate_json(projection) != reviewed.v1
        or any(
            frozen["provenance"]["v1"][key] != current[key]
            for key in ("source_sha256", "plan_sha256")
        )
    ):
        raise ValueError("Expected a matching audited PopSign v1 projection")

    # The worker verifies both development partitions. Only validation goes to ONNX.
    features, labels = prepare(
        projection,
        plan="v1",
        split=SPLIT,
        read=lambda key: read_local(source, key),
        check_cancelled=lambda: None,
    ).validation
    truth = labels.tolist()
    families = {}
    for preset, expected in _originals().items():
        path = exports / f"desktop-{preset.split('-')[0]}.onnx"
        raw = read_bounded(path, 4 * 1024 * 1024)
        if sha256(raw).hexdigest() != expected:
            raise ValueError("Desktop model differs from the reviewed export")
        families[preset] = _score(raw, features, truth)
    report = {
        "format": "signlab-original-validation/1",
        "scope": "supplementary-validation-only",
        "audit_protocol_sha256": sha256(protocol).hexdigest(),
        "projection_sha256": sha256(projection).hexdigest(),
        "split_order_sha256": reviewed.receipt["eligible_sha256"],
        "preprocessing": reviewed.v1.plan,
        "provider": "CPUExecutionProvider",
        "onnxruntime": ort.__version__,
        "numpy": np.__version__,
        "label_order": LABELS,
        "validation_truth": truth,
        "families": families,
    }
    payload = json.dumps(report, allow_nan=False, sort_keys=True, indent=2)
    write_record(study / "originals.json", (payload + "\n").encode())
    return families


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study", type=Path, required=True)
    parser.add_argument("--exports", type=Path, default=ROOT / "artifacts/comparison")
    args = parser.parse_args()
    try:
        families = score(args.study, args.exports)
    except (OSError, ValueError, KeyError, StorageError, TypeError):
        print("Check the private audit, inputs, pinned exports and output.", file=sys.stderr)
        return 1
    for preset, result in families.items():
        print(f"{preset} validation only: {result['correct']}/{result['count']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
