"""A complete fake study, generated inputs and an invented independent session."""

import json
from pathlib import Path
from typing import Any

import pytest

from signlab_worker import centering_replay as replay
from signlab_worker.training import eligibility, paired
from signlab_worker.training.example import write_example
from signlab_worker.training.graphs import PRESETS, build_model
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.paired_replay import Replay, _originals, load_replay
from signlab_worker.training.records import Settings, digest


def _fake_fit(setting: Settings, source: Path, root: Path, *args: object) -> bool:
    protocol = json.loads((root / "protocol.json").read_bytes())
    directory = root / replay._job(setting)
    directory.mkdir()
    model = directory / "best.keras"
    model.write_bytes(directory.name.encode())
    paired._save(
        directory / "run.json",
        {
            **protocol["provenance"][setting.plan],
            "settings": setting.model_dump(),
            "status": "succeeded",
            "manifest_sha256": protocol["projections"][setting.plan],
            "receipt_sha256": protocol["audit"]["receipt_sha256"],
            "split_order_sha256": protocol["audit"]["eligible_sha256"],
            "dataset_id": protocol["audit"]["dataset_id"],
            "label_order": LABELS,
            "checkpoint": {
                "sha256": digest(model),
                "initial_weights_sha256": "b" * 64,
                "seeded_weights_sha256": "b" * 64,
                "validation_predictions": [int(setting.plan == "v1"), 1, 2, 3, 4],
                "val_accuracy": 0.8 if setting.plan == "v1" else 1.0,
                "validation_inference_ms": [1.0] * 5,
                "training_ms": 1.0,
                "epoch": 1,
            },
        },
    )
    return True


def _session(directory: Path, *, missing: bool = False) -> None:
    attempts = []
    for i, cue in enumerate((*LABELS, "idle", "movement"), 1):
        seq = list(range(i * 10, i * 10 + 10))
        clip = {
            "seq": seq,
            "time_us": [n * 33000 for n in seq],
            "xyz": [[0.1] * 63] * 10,
            "predictions": {p: {"label": cue, "score": 0.9, "inference_ms": 1.0} for p in PRESETS},
        }
        attempts.append(
            {
                "number": i,
                "cue": cue,
                "truncated": False,
                "excluded": False,
                "clips": [clip] if cue in LABELS else [],
            }
        )
    sidecar = directory / "paired.json"
    paired._save(
        sidecar,
        {
            "format": "signlab-paired-replay/1",
            "purpose": "development",
            "detector": "signlab-desktop-detection/1",
            "diagnostic_sha256": "a" * 64,
            "originals": _originals(),
            "missing": {"signs": 0, "idle": 0, "movement": int(missing)},
            "attempts": attempts[:-1] if missing else attempts,
        },
    )
    paired._save(
        directory / "review.json",
        {
            "format": "signlab-centering-replay-review/2",
            "role": "fresh-confirmation",
            "purpose": "development",
            "review_id": "review-2",
            "diagnostic_sha256": "a" * 64,
            "sidecar_sha256": digest(sidecar),
            "signer_id": "new-signer",
            "session_id": "new-session",
            "recording_id": "new-recording",
        },
    )


@pytest.fixture
def grid(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    manifest = write_example(tmp_path / "input", "v1")
    data = json.loads(manifest.read_bytes())
    data.pop("plan")
    data.update(
        format="signlab-centering-development/1", dataset_id="fixture", review_id="review-1"
    )
    for row in data["samples"]:
        row.update(
            source_manifest_sha256="a" * 64,
            origin="licensed",
            permission_id="fixture",
            permitted_use="training",
            route="raw-hand",
        )
    paired._save(manifest, data)
    study = tmp_path / "study"
    monkeypatch.setattr(paired, "_launch", _fake_fit)
    receipt = eligibility.audit(manifest, split="groups-1").split
    assert paired.compare(manifest, split="groups-1", output=study, receipt=receipt)
    monkeypatch.setattr(paired, "_launch", lambda *args: pytest.fail("unexpected fit"))
    folder = tmp_path / "session"
    folder.mkdir()
    _session(folder)
    return {
        "study": study,
        "manifest": manifest,
        "split": "groups-1",
        "replay": folder / "paired.json",
        "replay_review": folder / "review.json",
        "output": tmp_path / "output",
    }


@pytest.mark.parametrize("missing", [False, True])
def test_replay_preserves_validation(
    grid: dict[str, Any], monkeypatch: pytest.MonkeyPatch, missing: bool
) -> None:
    if missing:
        _session(grid["replay"].parent, missing=True)
    calls: list[str] = []

    def score(study: Path, setting: Settings, sha: str, packet: Replay) -> dict[str, object]:
        calls.append(replay._job(setting))
        assert sha == digest(study / calls[-1] / "best.keras")
        return {
            "preset": setting.preset,
            "plan": setting.plan,
            "sidecar_sha256": packet.sha256,
            "predictions": list(range(5)),
            "inference_ms": [1.0] * 5,
        }

    monkeypatch.setattr(replay, "_score", score)
    frozen = {f: digest(f) for f in grid["study"].rglob("*") if f.is_file()}
    replay.rescore(**grid)
    report = json.loads((grid["output"] / "results.json").read_bytes())
    assert report["validation_results_sha256"] == digest(grid["study"] / "results.json")
    assert report["review_sha256"] == digest(grid["replay_review"])
    assert report["replay_sha256"] == digest(grid["replay"])
    assert len(calls) == len(set(calls)) == 18
    assert set(calls) == set(report["checkpoints"])
    assert set(report["families"]) == set(PRESETS)
    for family in report["families"].values():
        assert family["candidate_seed"] == (None if missing else 42)
        assert all(row["replay"]["complete"] == (not missing) for row in family["seeds"])
    assert frozen == {f: digest(f) for f in grid["study"].rglob("*") if f.is_file()}
    with pytest.raises(FileExistsError):
        replay.rescore(**grid)


@pytest.mark.parametrize(
    "problem",
    [
        "protocol.json",
        "inputs/v2.json",
        "inputs/split.json",
        "v2-recipe.json",
        "results",
        "best.keras",
        "run.json",
        "prior-replay",
        "review",
        "overlap",
        "synthetic",
        "nested",
    ],
)
def test_fail_before_inference(
    grid: dict[str, Any], monkeypatch: pytest.MonkeyPatch, problem: str
) -> None:
    monkeypatch.setattr(replay, "_score", lambda *args: pytest.fail("unexpected inference"))
    study: Path = grid["study"]
    if problem == "nested":
        grid["output"] = study / "nested"
    elif problem in ("review", "overlap", "synthetic"):
        path = grid["replay"] if problem == "synthetic" else grid["replay_review"]
        key, value = {
            "review": ("sidecar_sha256", "0" * 64),
            "overlap": ("signer_id", "signer-0"),
            "synthetic": ("purpose", "synthetic"),
        }[problem]
        paired._save(path, {**json.loads(path.read_bytes()), key: value})
    elif problem == "results":
        path = study / "results.json"
        paired._save(path, {**json.loads(path.read_bytes()), "status": "incomplete"})
    elif problem == "prior-replay":
        path = study / "lstm-417-44-v2/run.json"
        run = json.loads(path.read_bytes())
        run["checkpoint"]["replay"] = {}
        paired._save(path, run)
    elif problem in ("run.json", "best.keras"):
        (study / "lstm-417-44-v2" / problem).write_bytes(b"{}")
    else:
        (study / problem).write_bytes(b"{}")
    with pytest.raises((ValueError, OSError)):
        replay.rescore(**grid)
    assert not grid["output"].exists()


def test_reject_test_partition_before_opening_clips(
    grid: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    manifest = json.loads(grid["manifest"].read_bytes())
    manifest["samples"][-1]["partition"] = "test"
    paired._save(grid["manifest"], manifest)
    monkeypatch.setattr(eligibility, "read_local", lambda *args: pytest.fail("opened a clip"))
    with pytest.raises(ValueError):
        replay.rescore(**grid)
    assert not grid["output"].exists()


def test_score_uses_checked_model_bytes(tmp_path: Path) -> None:
    _session(tmp_path)
    packet = load_replay(tmp_path / "paired.json")
    setting = Settings(preset="dense-459", plan="v1", split="groups-1", seed=42, epochs=30)
    model = tmp_path / replay._job(setting) / "best.keras"
    model.parent.mkdir()
    build_model("dense-459").save(model)
    with pytest.raises(ValueError, match="Checkpoint changed"):
        replay._score(tmp_path, setting, "0" * 64, packet)
    scores = replay._score(tmp_path, setting, digest(model), packet)
    assert scores["preset"] == setting.preset
    assert scores["sidecar_sha256"] == packet.sha256
    assert isinstance(scores["predictions"], list) and len(scores["predictions"]) == 5
