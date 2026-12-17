"""Freeze one reviewed development split and run matched, isolated CPU fits."""

from __future__ import annotations

import hashlib
import json
import multiprocessing
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from signlab_worker.desktop_preprocessing import DesktopVersion

from .eligibility import Audit, _unique_fields, audit, read_bounded, read_local
from .graphs import PRESETS
from .inputs import LABELS, UNKNOWN, Identifier
from .paired_metrics import RULE, SEEDS, changes, summarize, validation
from .paired_replay import Replay, compare_replay, load_replay
from .records import ROOT, Settings, create_directory, digest, provenance
from .runner import Cancelled, train
from .splits import GROUPS, SplitReceipt

DETECTOR = ROOT / "apps/demo/resources/desktop-detection-v1.json"


class ReplayReview(BaseModel):
    """Independent provenance for one approved, single-session diagnostic export."""

    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)
    format: Literal["signlab-centering-replay-review/2"]
    purpose: Literal["development"]
    role: Literal["fresh-confirmation"]
    review_id: Identifier
    diagnostic_sha256: str
    sidecar_sha256: str
    signer_id: Identifier
    session_id: Identifier
    recording_id: Identifier


def _review(data: Audit, replay: Replay | None, path: Path | None) -> str | None:
    if replay and replay.purpose != data.mode:
        raise ValueError("Replay and training purpose must match")
    if replay is None or data.mode == "synthetic":
        if path is not None:
            raise ValueError("Unexpected review")
        return None
    if path is None:
        raise ValueError("Independent replay review required")
    raw = read_bounded(path, 8192)
    json.loads(raw, object_pairs_hook=_unique_fields)
    review = ReplayReview.model_validate_json(raw)
    if (
        review.diagnostic_sha256 != replay.diagnostic_sha256
        or review.sidecar_sha256 != replay.sha256
    ):
        raise ValueError("Wrong replay source")
    if review.review_id.casefold() in UNKNOWN:
        raise ValueError("Unverified replay review")
    for key, groups in data.groups.items():
        group = getattr(review, key)
        if group in groups or group.casefold() in UNKNOWN:
            raise ValueError("Replay group not independent")
    confirmations = [r for r in data.reservations if r.role == "confirmation"]
    for row in data.reservations:
        if row.role != "confirmation" and (
            row.sha256 in (review.diagnostic_sha256, review.sidecar_sha256)
            or any(getattr(row, k) == getattr(review, k) for k in GROUPS)
        ):
            raise ValueError("Replay overlaps a reserved source")
    if confirmations and not any(
        row.sha256 == review.diagnostic_sha256
        and all(getattr(row, k) == getattr(review, k) for k in GROUPS)
        for row in confirmations
    ):
        raise ValueError("Replay differs from reserved confirmation")
    return hashlib.sha256(raw).hexdigest()


def _save(path: Path, payload: object) -> None:
    temp = path.with_suffix(".tmp")
    with temp.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(payload, stream, indent=2, sort_keys=True, allow_nan=False)
        stream.write("\n")
    temp.replace(path)


def _fit_one(
    settings: Settings,
    source: Path,
    manifest: Path,
    output: Path,
    replay_path: Path | None,
    replay_sha256: str | None,
    shared_initial: Path,
    receipt_sha256: str,
    projection_sha256: str,
) -> None:
    """Spawn target. Keep input details, native libraries and exceptions out of the parent."""
    try:
        replay = load_replay(replay_path) if replay_path else None
        if replay and replay.sha256 != replay_sha256:
            raise ValueError("Replay changed")
        train(
            settings,
            manifest=manifest,
            output=output,
            read=lambda key: read_local(source, key),
            cancelled=lambda: False,
            replay=replay,
            shared_initial=shared_initial,
            receipt=SplitReceipt.verified(
                read_bounded(manifest.parent / "split.json", 8_000_000), receipt_sha256
            ),
            expected_projection=projection_sha256,
        )
    except (Cancelled, KeyboardInterrupt):
        raise SystemExit(130) from None
    except Exception:  # noqa: BLE001 - redact all private errors at the child process boundary.
        # Validation or backend errors can contain paths, input values or participant metadata.
        raise SystemExit(1) from None


def _launch(
    settings: Settings,
    source: Path,
    root: Path,
    replay_path: Path | None,
    replay_sha256: str | None,
    shared_initial: Path,
    receipt_sha256: str,
    projection_sha256: str,
) -> bool:
    manifest = root / "inputs" / f"{settings.plan}.json"
    output = root / f"{settings.preset}-{settings.seed}-{settings.plan}"
    child = multiprocessing.get_context("spawn").Process(
        target=_fit_one,
        args=(
            settings,
            source,
            manifest,
            output,
            replay_path,
            replay_sha256,
            shared_initial,
            receipt_sha256,
            projection_sha256,
        ),
    )
    child.start()
    try:
        child.join()
    except KeyboardInterrupt:
        child.terminate()
        child.join()
        raise
    if child.exitcode == 130:
        raise Cancelled
    return child.exitcode == 0


def _verified_checkpoint(root: Path, settings: Settings, frozen: dict[str, Any]) -> dict[str, Any]:
    directory = root / f"{settings.preset}-{settings.seed}-{settings.plan}"
    run = json.loads((directory / "run.json").read_bytes())
    expected = {
        **frozen["provenance"][settings.plan],
        "settings": settings.model_dump(),
        "status": "succeeded",
        "manifest_sha256": frozen["projections"][settings.plan],
        "receipt_sha256": frozen["audit"]["receipt_sha256"],
        "split_order_sha256": frozen["audit"]["eligible_sha256"],
        "dataset_id": frozen["audit"]["dataset_id"],
        "label_order": list(LABELS),
    }
    if any(run.get(key) != value for key, value in expected.items()):
        raise ValueError("The run does not match the frozen protocol")
    result: dict[str, Any] = run["checkpoint"]
    if digest(directory / "best.keras") != result["sha256"]:
        raise ValueError("Checkpoint changed")
    return result


def _measure(
    root: Path,
    runs: dict[str, Settings],
    truth: list[int],
    frozen: dict[str, Any],
    replay: Replay | None,
) -> dict[str, Any]:
    a = _verified_checkpoint(root, runs["v1"], frozen)
    b = _verified_checkpoint(root, runs["v2"], frozen)
    first = a if next(iter(runs)) == "v1" else b
    if not (
        a["initial_weights_sha256"] == b["initial_weights_sha256"] == first["seeded_weights_sha256"]
    ):
        raise ValueError("Different starting weights")
    score: dict[str, Any] = {
        "v1": validation(truth, a),
        "v2": validation(truth, b),
        "change": changes(truth, a["validation_predictions"], b["validation_predictions"]),
    }
    if replay:
        score["replay"] = compare_replay(replay, runs["v1"].preset, a["replay"], b["replay"])
    return score


def compare(
    manifest: Path,
    *,
    split: str,
    output: Path,
    replay_path: Path | None = None,
    replay_review: Path | None = None,
    audit_only: bool = False,
    receipt: SplitReceipt | None = None,
) -> bool:
    """Run the full preregistered grid. A failed arm cannot silently drop its paired seed."""
    for source in (manifest, replay_path, replay_review):
        if source and output.resolve().is_relative_to(source.resolve().parent):
            raise ValueError("Output must be separate from inputs")
    data = audit(manifest, split=split, expected=receipt, require_receipt=not audit_only)
    replay = load_replay(replay_path) if replay_path else None
    review_hash = _review(data, replay, replay_review)
    root = create_directory(output)
    inputs = root / "inputs"
    inputs.mkdir(mode=0o700)
    (inputs / "split.json").write_bytes(data.split.canonical())
    synthetic = data.mode == "synthetic"
    epochs = 2 if synthetic else 30
    plans: tuple[DesktopVersion, DesktopVersion] = ("v1", "v2")
    grid = [
        Settings(preset=preset, plan=version, split=split, seed=seed, epochs=epochs)
        for preset in PRESETS
        for n, seed in enumerate(SEEDS)
        for version in (plans[::-1] if n % 2 else plans)
    ]
    baseline: dict[str, dict[str, object]] = {}
    projections: dict[str, str] = {}
    for spec, setting in zip((data.v1, data.v2), grid[:2], strict=True):
        data.split.require_arm(spec)
        path = inputs / f"{setting.plan}.json"
        _save(path, spec.model_dump())
        projections[setting.plan] = digest(path)
        baseline[setting.plan] = provenance(setting)
        del baseline[setting.plan]["settings"]
    frozen: dict[str, Any] = {
        "format": "signlab-centering-study/1",
        "mode": data.mode,
        "uncertainties": [
            "Human boundary reviews (#58) and matched tracker comparisons (#43) remain incomplete.",
            "No alternative detector confirmed by #73 and #74. Freeze the original.",
            "Development evidence only. Do not infer release readiness or use sealed data.",
        ],
        "hypothesis": "Correct wrist XYZ subtraction improves matched validation accuracy.",
        "metrics": [
            "accuracy",
            "recall",
            "confusion",
            "training_ms",
            "inference_p95_ms",
            "improved",
            "regressed",
            "missed",
            "extra",
            "idle",
            "movement",
        ],
        "selection": RULE,
        "fit": {
            "optimizer": "Adam",
            "learning_rate": 0.0003,
            "batch_size": 32,
            "patience": 8,
            "best": "earliest maximum validation accuracy",
            "initialization": "fresh seeded graphs sharing the first arm's untrained tensors",
        },
        "references": [43, 58, 73],
        "label_order": LABELS,
        "minimum_observations": data.receipt["minimum_observations"],
        "seeds": SEEDS,
        "detector": "signlab-desktop-detection/1",
        "detector_sha256": digest(DETECTOR),
        "feature_layout": "primary-hand-xyz-position-velocity-30x126",
        "resample_first": True,
        "audit": data.receipt,
        "projections": projections,
        "provenance": baseline,
        "replay_sha256": replay.sha256 if replay else None,
        "review_sha256": review_hash,
        "runs": [s.model_dump() for s in grid],
    }
    _save(root / "protocol.json", frozen)
    _save(
        root / "v2-recipe.json",
        {
            "format": "signlab-centering-recipe/1",
            "refit_on_matched_inputs": True,
            "mode": data.mode,
            "settings": [s.model_dump(exclude={"split"}) for s in grid if s.plan == "v2"],
            "provenance": baseline["v2"],
            "feature_layout": frozen["feature_layout"],
            "detector_sha256": frozen["detector_sha256"],
        },
    )
    if audit_only:
        return True
    truth = [LABELS.index(r.label) for r in data.v1.samples if r.partition == "validation"]
    families: dict[str, list[dict[str, Any]]] = {p: [] for p in PRESETS}
    report: dict[str, Any] = {
        "format": "signlab-centering-results/1",
        "protocol_sha256": digest(root / "protocol.json"),
        "mode": data.mode,
        "label_order": LABELS,
        "status": "running",
        "families": {},
    }
    result_file = root / "results.json"
    _save(result_file, report)
    failed = False
    try:
        for offset in range(0, len(grid), 2):
            pair = grid[offset : offset + 2]
            preset, seed = pair[0].preset, pair[0].seed
            row: dict[str, Any] = {"seed": seed, "status": "failed"}
            with TemporaryDirectory(dir=root) as temporary:
                initial = Path(temporary) / "initial.bin"
                failures = [
                    s.plan
                    for s in pair
                    if not _launch(
                        s,
                        manifest.parent.resolve(),
                        root,
                        replay_path,
                        frozen["replay_sha256"],
                        initial,
                        data.split.sha256,
                        projections[s.plan],
                    )
                ]
            if failures:
                row["failed_plans"] = failures
            else:
                try:
                    row.update(_measure(root, {s.plan: s for s in pair}, truth, frozen, replay))
                    row["status"] = "succeeded"
                except (OSError, ValueError, TypeError, KeyError, IndexError):
                    row["failed_stage"] = "pair-verification"
            failed |= row["status"] != "succeeded"
            families[preset].append(row)
            report["families"][preset] = summarize(families[preset], synthetic=synthetic)
            _save(result_file, report)
        report["status"] = "incomplete" if failed else "succeeded"
    except (KeyboardInterrupt, Cancelled):
        report["status"] = "cancelled"
        raise
    finally:
        if report["status"] == "running":
            report["status"] = "incomplete"
        _save(result_file, report)
    return not failed
