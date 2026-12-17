"""Real worker process smoke runs. No historical data, checkpoints, API or database."""

import json
import multiprocessing
import os
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.training.example import write_example
from signlab_worker.training.graphs import PRESETS
from signlab_worker.training.inputs import LABELS, prepare
from signlab_worker.training.records import Settings, create_directory, digest
from signlab_worker.training.runner import Cancelled, split_order_sha256, train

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
        assert details["split_order_sha256"] == split_order_sha256(manifest.read_bytes())
        for field in ("plan_sha256", "source_sha256", "lock_sha256"):
            assert len(details[field]) == 64
        history = details["history"]
        assert len(history) == 2
        best = max(history, key=lambda row: row["val_accuracy"])
        checkpoint = details["checkpoint"]
        assert "replay" not in checkpoint
        assert len(checkpoint["initial_weights_sha256"]) == 64
        assert checkpoint["initial_weights_sha256"] == checkpoint["seeded_weights_sha256"]
        assert 0 < checkpoint["training_ms"] <= details["duration_ms"] + 1
        assert checkpoint["epoch"] == best["epoch"] == details["best_epoch"]
        assert checkpoint["sha256"] == digest(output / "best.keras")
        assert checkpoint["reload_max_absolute_error"] <= 1e-6
        restored = keras.saving.load_model(output / "best.keras", compile=False, safe_mode=True)
        x, y = inputs.validation
        prediction = restored(x, training=False).numpy()
        assert checkpoint["validation_predictions"] == prediction.argmax(axis=1).tolist()
        latency = checkpoint["validation_inference_ms"]
        assert len(latency) == len(y) and all(ms > 0 for ms in latency)
        assert np.mean(prediction.argmax(axis=1) == y) == pytest.approx(best["val_accuracy"])
        probabilities.append(prediction)
        histories.append(
            [[row[k] for k in ("loss", "accuracy", "val_loss", "val_accuracy")] for row in history]
        )
    np.testing.assert_allclose(probabilities[0], probabilities[1], atol=1e-6, rtol=0)
    np.testing.assert_allclose(histories[0], histories[1], atol=1e-6, rtol=0)


def test_shared_initialization_uses_only_untrained_tensors(tmp_path: Path) -> None:
    import keras

    from signlab_worker.training.fit import _initial_weights_sha256, _share_initial_weights
    from signlab_worker.training.graphs import build_model

    keras.utils.set_random_seed(44)
    first = build_model("lstm-417")
    frozen = _initial_weights_sha256(first)
    path = tmp_path / "initial.bin"
    _share_initial_weights(first, path)
    first.set_weights([np.zeros_like(tensor) for tensor in first.get_weights()])
    second = build_model("lstm-417")
    assert _initial_weights_sha256(second) != frozen
    _share_initial_weights(second, path)
    assert _initial_weights_sha256(second) == frozen
    assert _initial_weights_sha256(first) != frozen
    path.write_bytes(b"short")
    with pytest.raises(ValueError, match="Incomplete initialization"):
        _share_initial_weights(second, path)


def test_split_receipt_binds_the_order_and_labels_across_plans(tmp_path: Path) -> None:
    v1 = write_example(tmp_path / "one", "v1").read_bytes()
    v2 = write_example(tmp_path / "two", "v2").read_bytes()
    expected = split_order_sha256(v1)
    assert v1 != v2 and split_order_sha256(v2) == expected
    spec = json.loads(v2)
    rows = spec["samples"]
    rows[0], rows[5] = rows[5], rows[0]  # Two different clips of the same sign.
    assert split_order_sha256(json.dumps(spec).encode()) != expected
    rows[0], rows[5] = rows[5], rows[0]
    rows[-1]["label"] = "hello"
    assert split_order_sha256(json.dumps(spec).encode()) != expected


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


def test_scoring_includes_the_tail_and_rejects_invalid_output() -> None:
    import keras

    from signlab_worker.training.fit import _initial_weights_sha256, score_clips

    model = keras.Sequential([keras.Input(shape=(5,)), keras.layers.Dense(5, use_bias=False)])
    before = _initial_weights_sha256(model)
    model.set_weights([np.eye(5, dtype=np.float32)])
    assert _initial_weights_sha256(model) != before
    # The last clip falls outside the 32-example checkpoint probe.
    x = np.zeros((33, 5), dtype=np.float32)
    x[-1, 4] = 1
    predictions, latencies = score_clips(model, x, lambda: None)
    assert predictions == [0] * 32 + [4]
    assert len(latencies) == 33
    x[-1, 4] = np.nan
    with pytest.raises(ValueError, match="Invalid validation prediction"):
        score_clips(model, x, lambda: None)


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


def _run_isolated(job: Callable[[Path, Path], None], manifest: Path, output: Path) -> None:
    process = multiprocessing.get_context("spawn").Process(target=job, args=(manifest, output))
    process.start()
    process.join(timeout=150)
    if process.is_alive():
        process.kill()
        process.join()
        pytest.fail("Worker did not stop")
    assert process.exitcode == 0


def _train_with_replay(manifest: Path, output: Path) -> None:
    from signlab_worker.training.paired_replay import load_replay

    train(
        Settings(preset="dense-459", plan="v2", split="groups-1", seed=42, epochs=1),
        manifest=manifest,
        read=lambda key: (manifest.parent / (key + ".npy")).read_bytes(),
        output=output,
        cancelled=lambda: False,
        replay=load_replay(manifest.parent / "replay.json"),
    )


def test_replay_uses_the_selected_checkpoint_and_feature_plan(tmp_path: Path) -> None:
    import keras

    from signlab_worker.desktop_preprocessing import preprocess_desktop
    from signlab_worker.training.paired_replay import _originals

    manifest = write_example(tmp_path / "input", "v2")
    output = tmp_path / "scored"
    observations = np.random.default_rng(66).random((12, 21, 3), dtype=np.float32)
    prediction = {"label": "hello", "score": 0.7, "inference_ms": 1.0}
    clip = {
        "seq": list(range(12)),
        "time_us": [i * 33_333 for i in range(12)],
        "xyz": observations.reshape(12, 63).tolist(),
        "predictions": dict.fromkeys(PRESETS, prediction),
    }
    replay = {
        "format": "signlab-paired-replay/1",
        "purpose": "development",
        "diagnostic_sha256": "a" * 64,
        "detector": "signlab-desktop-detection/1",
        "originals": _originals(),
        "attempts": [
            {"number": 1, "cue": "hello", "truncated": False, "excluded": False, "clips": [clip]}
        ],
        "missing": {"signs": 0, "idle": 0, "movement": 0},
    }
    sidecar = manifest.parent / "replay.json"
    sidecar.write_text(json.dumps(replay), encoding="utf-8")
    _run_isolated(_train_with_replay, manifest, output)
    scored = record(output)["checkpoint"]["replay"]
    assert scored["sidecar_sha256"] == digest(sidecar)
    assert scored["plan"] == "v2" and scored["preset"] == "dense-459"
    restored = keras.saving.load_model(output / "best.keras", compile=False, safe_mode=True)
    features = preprocess_desktop(observations, version="v2")
    expected = restored(features[None], training=False).numpy()
    assert scored["predictions"] == [int(expected.argmax())]
    assert len(scored["inference_ms"]) == 1 and scored["inference_ms"][0] > 0


def test_cancel_after_first_epoch_removes_staged_model(tmp_path: Path) -> None:
    manifest = write_example(tmp_path / "input", "v1")
    output = tmp_path / "cancelled"
    _run_isolated(cancel_after_epoch, manifest, output)
    assert list(output.iterdir()) == [output / "run.json"]
    attempt = record(output)
    assert attempt["status"] == "cancelled" and len(attempt["history"]) == 1
    assert "checkpoint" not in attempt
