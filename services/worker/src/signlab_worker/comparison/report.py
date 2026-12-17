"""Verify isolated runs before publishing aggregate evidence or replaying any checkpoint."""

import math
from collections import Counter
from pathlib import Path
from statistics import median
from typing import Any

from signlab_contracts.presets import presets
from signlab_storage import LocalStore

from signlab_worker.features.batch import Projection, prepare_desktop
from signlab_worker.training.eligibility import audit
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.paired_metrics import validation
from signlab_worker.training.registry import FAMILIES, Experiment
from signlab_worker.training.splits import digest_json

from .fit import check_examples, completed
from .metrics import BASELINE, SEEDS, summarize
from .protocol import MAX_PARAMETERS, OPTIMIZER, TIMEOUT, matrix, read, verify, write

Checkpoints = dict[str, dict[int, tuple[Path, str]]]


def signer_sensitivity(
    truth: list[int],
    signers: list[str],
    baseline: dict[int, list[int]],
    guesses: dict[int, list[int]],
) -> list[float] | None:
    """Range of paired accuracy differences when omitting one validation signer at a time."""
    counts = Counter(signers)
    if len(counts) < 2:
        return None
    shifts: Counter[str] = Counter()
    for seed in SEEDS:
        for signer, label, prior, current in zip(
            signers, truth, baseline[seed], guesses[seed], strict=True
        ):
            shifts[signer] += (label == current) - (label == prior)
    total = sum(shifts.values())
    deltas = [
        (total - shifts[key]) / ((len(truth) - count) * len(SEEDS)) for key, count in counts.items()
    ]
    return [min(deltas), max(deltas)]


def verify_run(
    folder: Path,
    pin: str,
    job: Experiment,
    plan: dict[str, Any],
    dataset_id: str,
    truth: list[int],
) -> tuple[dict[str, Any], dict[str, Any]]:
    wall = read(folder.with_suffix(".json"))
    if wall["status"] != "finished" or wall["wall_seconds"] > TIMEOUT or not completed(folder, pin):
        raise ValueError("Incomplete comparison")
    run = read(folder / "run.json")
    cost = read(folder / "cost.json")
    expected = {
        **plan["provenance"],
        **OPTIMIZER,
        "format": "signlab-architecture-run/1",
        "settings": job.model_dump(mode="json"),
        "receipt_sha256": job.receipt_sha256,
        "dataset_version": job.dataset_version,
        "dataset_id": dataset_id,
        "split_order_sha256": plan["membership_sha256"],
        "feature_plan_sha256": plan["feature_plan_sha256"],
        "feature_bytes_sha256": plan["feature_bytes_sha256"],
        "label_order": list(LABELS),
        "train_count": plan["counts"]["train"],
        "validation_count": len(truth),
    }
    if any(run.get(key) != value for key, value in expected.items()):
        raise ValueError("Run differs from protocol")
    best: dict[str, Any] = run["checkpoint"]
    graph = best["graph"].copy()
    identity = graph.pop("graph_sha256")
    weights = folder / "best.keras"
    if (
        digest_json(graph) != identity
        or graph["architecture"] != expected["settings"]["architecture"]
        or graph["parameters"] != best["parameters"]
        or not 0 < graph["trainable_parameters"] <= MAX_PARAMETERS
        or best["file"] != weights.name
        or best["size_bytes"] != weights.stat().st_size
        or best["seeded_weights_sha256"] != best["initial_weights_sha256"]
        or best["weights_changed"] is not True
        or not 0 <= best["reload_max_absolute_error"] <= 1e-6
    ):
        raise ValueError("Unexpected graph or checkpoint")
    validation(truth, best)
    history = run["history"]
    peak = 0
    for epoch, row in enumerate(history, 1):
        if row["epoch"] != epoch or epoch > peak + OPTIMIZER["patience"]:
            raise ValueError("Unexpected training schedule")
        if peak == 0 or row["val_accuracy"] > history[peak - 1]["val_accuracy"]:
            peak = epoch
    if (
        not peak
        or peak != best["epoch"]
        or peak != run["best_epoch"]
        or history[peak - 1]["val_accuracy"] != best["val_accuracy"]
        or len(history) != min(job.epochs, peak + OPTIMIZER["patience"])
    ):
        raise ValueError("Inconsistent checkpoint selection")
    spent = {
        "peak_bytes": cost["peak_bytes"],
        "cpu_seconds": cost["cpu_seconds"],
        "wall_seconds": wall["wall_seconds"],
        "training_seconds": best["training_ms"] / 1000,
    }
    if any(not math.isfinite(x) or x <= 0 for x in spent.values()):
        raise ValueError("Invalid compute measurement")
    return best, {
        **spent,
        "epochs": len(history),
        "best_epoch": peak,
        "size_bytes": best["size_bytes"],
        "seed": job.seed,
    }


def collect(
    study: Path, pin: str, source: Projection, plan: dict[str, Any]
) -> tuple[dict[str, Any], Checkpoints]:
    samples = [s for s in source.manifest.samples if s.partition == "validation"]
    truth = [LABELS.index(s.label) for s in samples]
    signers = [s.signer_id for s in samples]
    checkpoints: Checkpoints = {key: {} for key in FAMILIES}
    predictions: dict[str, dict[int, list[int]]] = {key: {} for key in FAMILIES}
    latencies: dict[str, list[float]] = {key: [] for key in FAMILIES}
    graphs: dict[str, str] = {}
    parameters: dict[str, int] = {}
    compute: dict[str, list[dict[str, Any]]] = {key: [] for key in FAMILIES}
    for key, job in matrix(source, plan["version"]).items():
        folder = study / key
        best, cost = verify_run(folder, pin, job, plan, source.manifest.dataset_id, truth)
        family: str = job.architecture.id
        graph = best["graph"]
        if graphs.setdefault(family, graph["graph_sha256"]) != graph["graph_sha256"]:
            raise ValueError("Inconsistent model across seeds")
        parameters[family] = graph["trainable_parameters"]
        predictions[family][job.seed] = best["validation_predictions"]
        latencies[family].extend(best["validation_inference_ms"])
        checkpoints[family][job.seed] = (folder / "best.keras", best["sha256"])
        compute[family].append(cost)
    medians = {family: median(times) for family, times in latencies.items()}
    results = summarize(truth, predictions, parameters, medians)
    for family, times in latencies.items():
        results["families"][family].update(
            omit_one_signer_delta=signer_sensitivity(
                truth, signers, predictions[BASELINE], predictions[family]
            ),
            compute=compute[family],
            trainable_parameters=parameters[family],
            median_ms=medians[family],
            p95_ms=sorted(times)[math.ceil(0.95 * len(times)) - 1],
        )
    return {
        "format": "signlab-architecture-validation/1",
        "scope": source.receipt.scope,
        "protocol_sha256": pin,
        "counts": plan["counts"],
        "labels": list(LABELS),
        "checkpoint_grid_sha256": digest_json(
            [
                [key, seed, sha]
                for key, jobs in checkpoints.items()
                for seed, (_, sha) in jobs.items()
            ]
        ),
        **results,
    }, checkpoints


def report(
    study: Path,
    store: LocalStore,
    pin: str,
    *,
    review: Path | None = None,
    manifest: Path | None = None,
) -> None:
    source, plan = verify(study, store, pin)
    data = prepare_desktop(
        store, presets()["A"], source, version=plan["version"], desktop_version="v2"
    )
    check_examples(data, source.manifest, plan["feature_bytes_sha256"])
    results, checkpoints = collect(study, pin, source, plan)
    path = study / "validation.json"
    if path.exists():
        if read(path) != results:
            raise ValueError("Validation decision changed")
    else:
        write(path, results)
    if review is None:
        return
    if manifest is None or not plan["diagnostic_review_sha256"]:
        raise ValueError("No reviewed session registered")

    from .diagnostic import compare_replay, reviewed_session

    reviewed = audit(
        manifest, split=source.manifest.split_id, expected=source.receipt, require_receipt=True
    )
    diagnostic = study / "diagnostic.json"
    validation_pin = digest_json(results)
    if diagnostic.exists():
        reviewed_session(review, reviewed, plan["diagnostic_review_sha256"])
        saved = read(diagnostic)
        checksum = saved.pop("content_sha256")
        if checksum != digest_json(saved) or saved["validation_sha256"] != validation_pin:
            raise ValueError("Changed diagnostic record or review")
        return
    replay = compare_replay(
        review,
        checkpoints,
        audit=reviewed,
        review_sha256=plan["diagnostic_review_sha256"],
        detector_sha256=plan["detector_sha256"],
    )
    payload = {**replay, "validation_sha256": validation_pin}
    write(diagnostic, {**payload, "content_sha256": digest_json(payload)})
