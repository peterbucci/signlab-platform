"""Real worker process smoke runs. No historical data, checkpoints, API or database."""

import json
import multiprocessing
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.training.example import write_example
from signlab_worker.training.graphs import PRESETS
from signlab_worker.training.inputs import LABELS, prepare
from signlab_worker.training.records import Settings, create_directory, digest
from signlab_worker.training.runner import Cancelled, train

SOURCE = Path(__file__).resolve().parents[1] / "src"


def cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "signlab_worker.training", *args],
        cwd=SOURCE,
        env={**os.environ, "PYTHONPATH": str(SOURCE)},
        text=True,
        check=False,
        capture_output=True,
        timeout=150,
    )


def run(
    manifest: Path, output: Path, preset: str, plan: str = "v2"
) -> subprocess.CompletedProcess[str]:
    return cli(
        "train",
        "--manifest",
        str(manifest),
        "--output",
        str(output),
        "--preset",
        preset,
        "--plan",
        plan,
        "--split",
        "groups-1",
        "--seed",
        "42",
        "--threads",
        "1",
        "--epochs",
        "2",
    )


def record(output: Path) -> dict[str, Any]:
    content = (output / "run.json").read_bytes()
    assert output.parent.name not in content.decode() and "clip-0" not in content.decode()
    result: dict[str, Any] = json.loads(content)
    return result


@pytest.mark.parametrize("preset", PRESETS)
def test_train_reload_and_seeded_repeat(tmp_path: Path, preset: str) -> None:
    import keras

    directory = tmp_path / "example"
    example = cli("example", "--plan", "v2", "--output", str(directory))
    assert example.returncode == 0, example.stderr
    manifest = directory / "manifest.json"
    inputs = prepare(
        manifest.read_bytes(),
        split="groups-1",
        plan="v2",
        read=lambda key: (directory / f"{key}.npy").read_bytes(),
        check_cancelled=lambda: None,
    )
    probabilities = []
    histories = []
    for attempt in ("first", "repeat"):
        output = tmp_path / attempt
        result = run(manifest, output, preset)
        assert result.returncode == 0, result.stderr
        assert {p.name for p in output.iterdir()} == {"run.json", "best.keras"}
        details = record(output)
        assert details["status"] == "succeeded"
        assert details["label_order"] == list(LABELS)
        assert details["settings"]["seed"] == 42 and details["settings"]["preset"] == preset
        assert details["train_count"] == 15 and details["validation_count"] == 5
        assert details["manifest_sha256"] == digest(manifest)
        for field in ("plan_sha256", "source_sha256", "lock_sha256"):
            assert len(details[field]) == 64
        history = details["history"]
        assert len(history) == 2
        best = max(history, key=lambda row: row["val_accuracy"])
        checkpoint = details["checkpoint"]
        assert checkpoint["epoch"] == best["epoch"] == details["best_epoch"]
        assert checkpoint["sha256"] == digest(output / "best.keras")
        assert checkpoint["reload_max_absolute_error"] <= 1e-6
        restored = keras.saving.load_model(output / "best.keras", compile=False, safe_mode=True)
        x, y = inputs.validation
        prediction = restored(x, training=False).numpy()
        assert np.mean(prediction.argmax(axis=1) == y) == pytest.approx(best["val_accuracy"])
        probabilities.append(prediction)
        histories.append(
            [[row[k] for k in ("loss", "accuracy", "val_loss", "val_accuracy")] for row in history]
        )
    np.testing.assert_allclose(probabilities[0], probabilities[1], atol=1e-6, rtol=0)
    np.testing.assert_allclose(histories[0], histories[1], atol=1e-6, rtol=0)


@pytest.mark.parametrize(
    "changes",
    [
        {"preset": "unknown"},
        {"seed": -1},
        {"seed": True},
        {"threads": 0},
        {"threads": 5},
        {"epochs": 31},
        {"learning_rate": 0.99},
        {"plan": "v3"},
        {"split": "../groups"},
    ],
)
def test_unsupported_settings(changes: dict[str, Any]) -> None:
    options: dict[str, Any] = {"preset": PRESETS[0], "plan": "v2", "seed": 42, "split": "groups-1"}
    with pytest.raises(ValueError):
        Settings.model_validate(options | changes)


def test_validation_weights_a_short_last_batch_and_resets_metrics() -> None:
    import keras

    from signlab_worker.training.fit import _epoch

    # The all-zero network always chooses class zero. Only the last sample is wrong.
    model = keras.Sequential(
        [
            keras.Input(shape=(1,)),
            keras.layers.Dense(5, activation="softmax", kernel_initializer="zeros"),
        ]
    )
    model.compile(loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    x = np.zeros((33, 1), dtype=np.float32)
    y = np.zeros(33, dtype=np.int64)
    y[-1] = 1
    _, accuracy = _epoch(model, (x, y), lambda: None)
    assert accuracy == pytest.approx(32 / 33)
    _, accuracy = _epoch(model, (x[-1:], y[-1:]), lambda: None)
    assert accuracy == 0.0


def test_mismatch_and_existing_output_are_isolated(tmp_path: Path) -> None:
    manifest = write_example(tmp_path / "input", "v1")
    output = tmp_path / "failed"
    result = run(manifest, output, "dense-459")
    assert result.returncode != 0 and str(manifest) not in result.stderr
    failure = record(output)
    assert failure["status"] == "failed" and failure["failed_stage"] == "inputs"
    assert failure["history"] == [] and not (output / "best.keras").exists()
    archived = tmp_path / "archive"
    archived.mkdir()
    original = archived / "best.keras"
    original.write_bytes(b"untouched")
    assert run(manifest, archived, "dense-459", "v1").returncode != 0
    assert list(archived.iterdir()) == [original] and original.read_bytes() == b"untouched"
    nested = manifest.parent / "oops"
    assert run(manifest, nested, "dense-459", "v1").returncode != 0
    assert not nested.exists()
    with pytest.raises(ValueError):
        create_directory(output / "nested")
    with pytest.raises(ValueError):
        create_directory(SOURCE / "private")


def cancel_after_epoch(manifest: Path, output: Path) -> None:
    with pytest.raises(Cancelled):
        train(
            Settings(preset="dense-459", plan="v1", split="groups-1", seed=42),
            manifest=manifest,
            read=lambda key: (manifest.parent / (key + ".npy")).read_bytes(),
            output=output,
            cancelled=lambda: bool(record(output)["history"]),
        )


def test_cancel_after_first_epoch_removes_staged_model(tmp_path: Path) -> None:
    manifest = write_example(tmp_path / "input", "v1")
    output = tmp_path / "cancelled"
    process = multiprocessing.get_context("spawn").Process(
        target=cancel_after_epoch, args=(manifest, output)
    )
    process.start()
    process.join(timeout=150)
    if process.is_alive():
        process.kill()
        process.join()
        pytest.fail("Worker did not stop")
    assert process.exitcode == 0
    assert list(output.iterdir()) == [output / "run.json"]
    attempt = record(output)
    assert attempt["status"] == "cancelled" and len(attempt["history"]) == 1
    assert "checkpoint" not in attempt
