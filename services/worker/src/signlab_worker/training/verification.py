"""Exercise all seven fresh models on one tiny synthetic split. No model selection."""

from __future__ import annotations

import json
import os
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Any

import numpy as np
from signlab_contracts.presets import presets as feature_plans
from signlab_storage import LocalStore

from signlab_worker.features.batch import Projection, build, prepare_desktop
from signlab_worker.features.registration import register_projection

from .eligibility import audit
from .example import write_example
from .export_check import verify_export
from .inputs import LABELS
from .records import create_directory, digest, persist
from .registry import FAMILIES, Experiment, baseline, preset, summary
from .runner import Cancelled, train_cached

if TYPE_CHECKING:
    import keras

    from signlab_worker.desktop_preprocessing import FloatArray

ORDER_ATOL = 1e-5


def order_probe(model: keras.Model, examples: FloatArray, *, invariant: bool) -> float:
    """Reverse already processed rows, including their velocity columns."""
    forward = model(examples, training=False).numpy()
    reverse = model(examples[:, ::-1].copy(), training=False).numpy()
    delta = float(np.max(np.abs(forward - reverse)))
    if not np.isfinite(delta) or (delta <= ORDER_ATOL) != invariant:
        raise ValueError("Unexpected response to reversing fixed feature rows")
    return delta


def _check_model(directory: Path, settings: Experiment, examples: FloatArray) -> dict[str, object]:
    import keras

    run: dict[str, Any] = json.loads((directory / "run.json").read_bytes())
    checkpoint = directory / "best.keras"
    if (
        run["format"] != "signlab-architecture-run/1"
        or run["status"] != "succeeded"
        or run["settings"] != settings.model_dump(mode="json")
        or len(run["history"]) != 1
        or not run["checkpoint"]["weights_changed"]
        or digest(checkpoint) != run["checkpoint"]["sha256"]
    ):
        raise ValueError("Expected a fresh matching one-step run")
    model = keras.saving.load_model(checkpoint, compile=False, safe_mode=True)
    graph = summary(model, settings.architecture)
    if graph != run["checkpoint"]["graph"]:
        raise ValueError("Reloaded graph changed")
    error = verify_export(model, examples, directory)
    delta = order_probe(model, examples, invariant=settings.architecture.id == "dense-459-v1")
    return {
        "status": "verified",
        "graph": graph,
        "cpu_training": True,
        "keras_reload_max_error": run["checkpoint"]["reload_max_absolute_error"],
        "saved_model_max_error": error,
        "browser_qualified": False,
        "reversed_rows_max_difference": delta,
    }


def verify_all(output: Path, cancelled: Callable[[], bool]) -> bool:
    """Write only summary data. Drop every synthetic checkpoint and serving export."""
    root = create_directory(output)
    results: dict[str, dict[str, object]] = {}
    report: dict[str, object] = {
        "format": "signlab-architecture-check/1",
        "status": "running",
        "scope": "synthetic",
        "seed": 42,
        "label_order": LABELS,
        "features": baseline().model_dump(),
        "families": results,
    }
    persist(root, report)
    try:
        # Each temporary fit owns a separate run record, outside the report tree.
        with TemporaryDirectory(dir=root.parent) as scratch:
            work = Path(scratch)
            os.environ["KERAS_HOME"] = str(work / "keras")
            manifest = write_example(work / "example", "v2")
            receipt = audit(manifest, split="groups-1").split
            store = LocalStore(work / "store")
            arm, ids = register_projection(
                store, source=manifest, split="groups-1", receipt=receipt
            )
            source = Projection(arm, receipt, ids)
            plan = feature_plans()["A"]
            batch = build(store, plan, source).dataset
            data = prepare_desktop(store, plan, source, version=batch.version, desktop_version="v2")
            report.update(
                dataset_version=batch.version,
                receipt_sha256=receipt.sha256,
                train_count=len(data.train[1]),
                validation_count=len(data.validation[1]),
            )
            for key in FAMILIES:
                if cancelled():
                    raise Cancelled
                settings = Experiment(
                    architecture=preset(key),
                    features=baseline(),
                    label_order=LABELS,
                    dataset_version=batch.version,
                    receipt_sha256=receipt.sha256,
                    plan="v2",
                    split=arm.split_id,
                    seed=42,
                    epochs=1,
                )
                directory = work / key
                try:
                    train_cached(
                        settings, source=source, store=store, output=directory, cancelled=cancelled
                    )
                    results[key] = _check_model(directory, settings, data.validation[0])
                    import keras

                    keras.backend.clear_session()
                except ImportError:
                    results[key] = {"status": "unavailable"}
                except (ValueError, RuntimeError, OSError, FloatingPointError):
                    results[key] = {"status": "failed"}
                    raise
                finally:
                    persist(root, report)
        if cancelled():
            raise Cancelled
        complete = all(r["status"] == "verified" for r in results.values())
        report["status"] = "succeeded" if complete else "unavailable"
        return complete
    except (Cancelled, KeyboardInterrupt):
        report["status"] = "cancelled"
        raise
    finally:
        if report["status"] == "running":
            report["status"] = "failed"
        persist(root, report)
