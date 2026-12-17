"""Synthetic end-to-end evidence for #98. Keep the historical pairing grid unchanged."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from signlab_contracts.presets import presets
from signlab_storage import LocalStore

from signlab_worker.features.batch import Projection, build
from signlab_worker.features.registration import register_projection
from signlab_worker.training import registry
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.records import WORKER
from signlab_worker.training.runner import Cancelled, train_cached
from signlab_worker.training.splits import digest_json

COUNTS = {
    "dense-459-v1": 34_054,
    "tcn-439-v1": 198_021,
    "lstm-417-v1": 262_918,
    "cnn-transformer-v1": 58_181,
    "transformer-v1": 42_053,
    "mamba-v1": 23_957,
    "gru-v1": 64_997,
}


def _cli(*args: str) -> subprocess.CompletedProcess[str]:
    packages = WORKER.parents[1] / "packages"
    pythonpath = os.pathsep.join(
        str(p) for p in (WORKER / "src", packages / "storage/src", packages / "contracts/src")
    )
    return subprocess.run(
        [sys.executable, "-m", "signlab_worker.training", *args],
        env={**os.environ, "PYTHONPATH": pythonpath},
        text=True,
        capture_output=True,
        check=False,
        timeout=240,
    )


def test_seven_fresh_graphs_on_one_cache(tmp_path: Path) -> None:
    root = tmp_path / "check"
    result = _cli("verify-architectures", "--output", str(root))
    assert result.returncode == 0, result.stderr
    assert [p.name for p in root.iterdir()] == ["run.json"]
    report = json.loads((root / "run.json").read_bytes())
    assert report["status"] == "succeeded" and report["scope"] == "synthetic"
    assert (report["train_count"], report["validation_count"]) == (15, 5)
    assert report["features"] == registry.baseline().model_dump(mode="json")
    assert report["label_order"] == list(LABELS)
    assert report["families"].keys() == COUNTS.keys()
    for key, count in COUNTS.items():
        row = report["families"][key]
        assert row["status"] == "verified" and row["cpu_training"] and not row["browser_qualified"]
        assert row["keras_reload_max_error"] <= 1e-6
        assert row["saved_model_max_error"] <= 1e-5
        assert (row["reversed_rows_max_difference"] <= 1e-5) == (key == "dense-459-v1")
        graph = row["graph"]
        assert graph["graph_sha256"] == digest_json(
            {k: v for k, v in graph.items() if k != "graph_sha256"}
        )
        assert graph["architecture"] == registry.preset(key).model_dump()
        assert graph["trainable_parameters"] == graph["parameters"] == count
        assert graph["input_shape"] == [30, 126] and graph["output_width"] == 5
        assert (
            graph["requires_complete_clip"]
            and not graph["streaming"]
            and not graph["supports_mask"]
        )
        assert graph["name"] and graph["temporal_operations"] and graph["pooling"]
        assert ("SelectiveScan" in graph["operations"]) == (key == "mamba-v1")
    assert str(tmp_path) not in json.dumps(report)


def _source(tmp_path: Path) -> tuple[LocalStore, Projection]:
    manifest = write_example(tmp_path / "example", "v2")
    receipt = audit(manifest, split="groups-1").split
    store = LocalStore(tmp_path / "store")
    arm, keys = register_projection(store, source=manifest, receipt=receipt, split="groups-1")
    return store, Projection(arm, receipt, keys)


def test_custom_mamba_training_and_fresh_safe_reload(tmp_path: Path) -> None:
    store, source = _source(tmp_path)
    version = build(store, presets()["A"], source).dataset.version
    settings = tmp_path / "settings.json"
    settings.write_text('{"id":"mamba-v1","state_size":3,"expansion":1,"width":16}')
    receipt = tmp_path / "split.json"
    receipt.write_bytes(source.receipt.canonical())
    output = tmp_path / "fit"
    args = [
        "train-cached",
        "--manifest",
        str(tmp_path / "example" / "manifest.json"),
        "--split",
        "groups-1",
        "--receipt",
        str(receipt),
        "--split-sha256",
        source.receipt.sha256,
        "--dataset-version",
        version,
        "--store",
        str(tmp_path / "store"),
        "--seed",
        "42",
        "--epochs",
        "1",
        "--output",
        str(output),
    ]
    invalid = _cli(*args, "--preset", "mamba")
    assert invalid.returncode != 0 and not output.exists()
    result = _cli(*args, "--architecture", str(settings))
    assert result.returncode == 0, result.stderr
    run = json.loads((output / "run.json").read_bytes())
    assert run["format"] == "signlab-architecture-run/1"
    assert run["status"] == "succeeded" and run["dataset_version"] == version
    assert run["receipt_sha256"] == source.receipt.sha256
    assert run["feature_plan_sha256"] == presets()["A"].sha256
    assert run["checkpoint"]["weights_changed"]
    import keras

    from signlab_worker.training.selective import SelectiveScan

    model = keras.saving.load_model(output / "best.keras", compile=False, safe_mode=True)
    assert isinstance(model.get_layer("mamba_0_scan"), SelectiveScan)
    assert model.get_layer("mamba_0_scan").log_a.shape == (16, 3)
    assert (
        registry.summary(
            model,
            registry.preset("mamba-v1").model_copy(
                update={"state_size": 3, "expansion": 1, "width": 16}
            ),
        )
        == run["checkpoint"]["graph"]
    )
    with pytest.raises(ValueError, match="architecture"):
        registry.summary(model, registry.preset("dense-459-v1"))


def test_cached_requests_fail_before_fitting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store, source = _source(tmp_path)
    version = build(store, presets()["v1"], source).dataset.version
    job = registry.Experiment(
        plan="v2",
        split="groups-1",
        features=registry.baseline(),
        architecture=registry.preset("cnn-transformer-v1"),
        label_order=LABELS,
        seed=42,
        receipt_sha256=source.receipt.sha256,
        dataset_version=version,
    )
    monkeypatch.setattr(registry, "build", lambda c: pytest.fail("unexpected graph construction"))
    with pytest.raises(ValueError, match="Extra inputs"):
        train_cached(
            job.model_copy(update={"legacy_checkpoint": "ignored"}),
            store=store,
            source=source,
            output=tmp_path / "invalid",
            cancelled=lambda: False,
        )
    assert not (tmp_path / "invalid").exists()
    for name, edits in (
        ("v1-feature-cache", {}),
        ("wrong-receipt", {"receipt_sha256": "7" * 64}),
        ("wrong-split", {"split": "other"}),
    ):
        output = tmp_path / name
        with pytest.raises(ValueError):
            train_cached(
                job.model_copy(update=edits),
                store=store,
                source=source,
                output=output,
                cancelled=lambda: False,
            )
        record = json.loads((output / "run.json").read_bytes())
        assert record["status"] == "failed" and record["failed_stage"] == "inputs"
        assert not (output / "best.keras").exists()
    with pytest.raises(Cancelled):
        train_cached(
            job, store=store, source=source, output=tmp_path / "stop", cancelled=lambda: True
        )
    assert json.loads((tmp_path / "stop" / "run.json").read_bytes())["status"] == "cancelled"


@pytest.mark.parametrize("unavailable", [True, False])
def test_incomplete_verification_never_reports_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, unavailable: bool
) -> None:
    from signlab_worker.training import verification

    root = tmp_path / "result"
    completed = False

    def attempt(*args: object, **kwargs: object) -> None:
        if unavailable:
            raise registry.Unavailable("mamba-v1")

    def check(*args: object) -> dict[str, object]:
        nonlocal completed
        completed = True
        return {"status": "verified"}

    monkeypatch.setenv("KERAS_HOME", str(tmp_path / "keras"))
    monkeypatch.setattr(verification, "FAMILIES", {"mamba-v1": registry.FAMILIES["mamba-v1"]})
    monkeypatch.setattr(verification, "train_cached", attempt)
    monkeypatch.setattr(verification, "_check_model", check)
    if unavailable:
        assert not verification.verify_all(root, lambda: False)
    else:
        with pytest.raises(Cancelled):
            verification.verify_all(root, lambda: completed)
    report = json.loads((root / "run.json").read_bytes())
    assert report["status"] == ("unavailable" if unavailable else "cancelled")
    if unavailable:
        assert report["families"] == {"mamba-v1": {"status": "unavailable"}}
