"""One process per request. CLI and future queue adapters call train()."""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from typing import TYPE_CHECKING

from .records import Settings, create_directory, persist, provenance

if TYPE_CHECKING:
    from signlab_storage import ArtifactStore

    from signlab_worker.features.batch import Projection

    from .inputs import Prepared
    from .paired_replay import Replay
    from .registry import Experiment
    from .splits import SplitReceipt


class Cancelled(Exception):
    """Cooperative cancellation at a safe boundary."""


def split_order_sha256(raw: bytes) -> str:
    """Bind labels, raw digests, groups, partitions and row order across feature plans."""
    ordered = json.dumps(json.loads(raw)["samples"], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(ordered.encode("utf-8")).hexdigest()


def _configure_cpu(threads: int) -> None:
    # Set these before importing NumPy or Keras in the fresh worker.
    os.environ.update(
        KERAS_BACKEND="tensorflow",
        CUDA_VISIBLE_DEVICES="-1",
        TF_ENABLE_ONEDNN_OPTS="0",
        TF_CPP_MIN_LOG_LEVEL="2",
        TF_NUM_INTRAOP_THREADS=str(threads),
        TF_NUM_INTEROP_THREADS="1",
        OMP_NUM_THREADS=str(threads),
        OPENBLAS_NUM_THREADS=str(threads),
        MKL_NUM_THREADS=str(threads),
    )


def train(
    settings: Settings,
    *,
    manifest: Path,
    read: Callable[[str], bytes],
    output: Path,
    cancelled: Callable[[], bool],
    replay: Replay | None = None,
    shared_initial: Path | None = None,
    receipt: SplitReceipt | None = None,
    expected_projection: str | None = None,
) -> None:
    """Read a private manifest and resolve only its approved raw development artifacts."""
    if output.resolve().is_relative_to(manifest.resolve().parent):
        raise ValueError("Output would modify the input directory")

    def load(check: Callable[[], None], record: dict[str, object]) -> Prepared:
        from .eligibility import _projection, read_bounded
        from .inputs import Manifest, prepare

        raw = read_bounded(manifest, 8_000_000)
        actual = hashlib.sha256(raw).hexdigest()
        if expected_projection is not None and actual != expected_projection:
            raise ValueError("Changed projection before training")
        projection = Manifest.model_validate_json(raw)
        if receipt is None:
            # The only standalone input without a reviewed split is the exact fixture.
            _projection(projection)
        else:
            receipt.require_arm(projection)
            record["receipt_sha256"] = receipt.sha256
        record["manifest_sha256"] = actual
        record["split_order_sha256"] = split_order_sha256(raw)
        return prepare(
            raw, plan=settings.plan, split=settings.split, read=read, check_cancelled=check
        )

    _run(settings, output, cancelled, load, replay=replay, shared_initial=shared_initial)


def train_cached(
    settings: Experiment,
    *,
    store: ArtifactStore,
    source: Projection,
    output: Path,
    cancelled: Callable[[], bool],
) -> None:
    """Fit a new architecture from a verified #24 version with #25 membership."""
    from signlab_contracts.presets import presets

    from signlab_worker.features.batch import prepare_desktop
    from signlab_worker.features.compatibility import require_compatible

    from .registry import Experiment

    # Revalidate even an in-process caller's copied Pydantic settings.
    settings = Experiment.model_validate(vars(settings))

    def load(check: Callable[[], None], record: dict[str, object]) -> Prepared:
        plan = presets()["A"]
        require_compatible(plan, settings.features)
        if (
            settings.split != source.manifest.split_id
            or settings.label_order != source.manifest.label_order
            or settings.receipt_sha256 != source.receipt.sha256
            or source.manifest.plan != "signlab-desktop-preprocessing/2"
        ):
            raise ValueError("Unexpected split, vocabulary or projection")
        record.update(
            receipt_sha256=source.receipt.sha256,
            split_order_sha256=source.receipt.eligible_sha256,
            feature_plan_sha256=plan.sha256,
            dataset_version=settings.dataset_version,
        )
        check()
        return prepare_desktop(
            store, plan, source, version=settings.dataset_version, desktop_version="v2"
        )

    _run(settings, output, cancelled, load)


def _run(
    settings: Settings | Experiment,
    output: Path,
    cancelled: Callable[[], bool],
    load: Callable[[Callable[[], None], dict[str, object]], Prepared],
    *,
    replay: Replay | None = None,
    shared_initial: Path | None = None,
) -> None:
    started = monotonic()
    directory = create_directory(output)
    history: list[dict[str, float]] = []
    record: dict[str, object] = {
        "format": "signlab-desktop-run/1"
        if isinstance(settings, Settings)
        else "signlab-architecture-run/1",
        "status": "running",
        "history": history,
    }

    def check() -> None:
        if cancelled():
            raise Cancelled

    def report_epoch(metrics: dict[str, float], best_epoch: int) -> None:
        history.append(metrics)
        record["best_epoch"] = best_epoch
        persist(directory, record)
        check()

    stage = "setup"
    try:
        _configure_cpu(settings.threads)
        record.update(provenance(settings))
        persist(directory, record)
        check()
        stage = "inputs"
        from .inputs import LABELS

        data = load(check, record)
        record.update(
            dataset_id=data.dataset_id,
            label_order=LABELS,
            train_count=len(data.train[1]),
            validation_count=len(data.validation[1]),
        )
        check()
        stage = "training"
        with TemporaryDirectory(dir=directory) as staging:
            # Do not inherit a user's Keras dtype, channel order or other local defaults.
            os.environ["KERAS_HOME"] = staging
            from tensorflow.errors import OpError

            from .fit import BATCH_SIZE, LEARNING_RATE, PATIENCE, fit

            record.update(
                optimizer="Adam",
                learning_rate=LEARNING_RATE,
                batch_size=BATCH_SIZE,
                patience=PATIENCE,
                monitor="val_accuracy",
                loss="sparse_categorical_crossentropy",
            )
            checkpoint = Path(staging) / "best.keras"
            try:
                selected = fit(
                    settings,
                    data,
                    checkpoint,
                    check,
                    report_epoch,
                    replay=replay,
                    shared_initial=shared_initial,
                )
            except OpError as error:
                raise RuntimeError("TensorFlow training failed") from error
            stage = "checkpoint"
            check()
            checkpoint.replace(directory / "best.keras")
        record.update(status="succeeded", checkpoint=selected)
    except ImportError:
        if not isinstance(settings, Settings):
            record.update(status="unavailable", failed_stage=stage)
        raise
    except (Cancelled, KeyboardInterrupt):
        record["status"] = "cancelled"
        raise
    finally:
        # Even unexpected exceptions leave a safe failure record without exception text,
        # which can contain paths, input rows or TensorFlow diagnostics.
        if record["status"] == "running":
            record.update(status="failed", failed_stage=stage)
        record["duration_ms"] = round((monotonic() - started) * 1000)
        persist(directory, record)
