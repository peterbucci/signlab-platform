"""Protocol, integrity, failure accounting and selection checks on generated inputs."""

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from signlab_worker.training import paired
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.graphs import PRESETS
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.paired_metrics import SEEDS, changes, summarize, validation
from signlab_worker.training.paired_replay import Replay
from signlab_worker.training.records import Settings, digest
from signlab_worker.training.runner import Cancelled, split_order_sha256


def load(path: Path) -> dict[str, Any]:
    record: dict[str, Any] = json.loads(path.read_bytes())
    return record


def test_audit_freezes_both_plans_and_reusable_recipe(tmp_path: Path) -> None:
    source = write_example(tmp_path / "in", "v2")
    original = digest(source)
    root = tmp_path / "study"
    assert paired.compare(source, split="groups-1", output=root, audit_only=True)
    a, b = (load(root / "inputs" / f"{plan}.json") for plan in ("v1", "v2"))
    assert a.pop("plan") != b.pop("plan")
    assert a == b
    protocol = load(root / "protocol.json")
    assert protocol["mode"] == "synthetic" and protocol["resample_first"]
    assert protocol["audit"]["source_sha256"] == original == digest(source)
    assert protocol["audit"]["eligible_sha256"] == split_order_sha256(source.read_bytes())
    assert protocol["detector_sha256"] == digest(paired.DETECTOR)
    assert protocol["seeds"] == [42, 43, 44]
    assert len(protocol["runs"]) == 18
    assert not (root / "results.json").exists()
    recipe = load(root / "v2-recipe.json")
    assert len(recipe["settings"]) == 9
    assert all(s["plan"] == "v2" and "split" not in s for s in recipe["settings"])
    with pytest.raises(FileExistsError):
        paired.compare(source, split="groups-1", output=root)
    with pytest.raises(ValueError):
        paired.compare(source, split="groups-1", output=source.parent / "results")


def test_fresh_dense_pair_matches_initialization_and_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Exercise real isolated Keras jobs, keeping CI to one pair. The CLI always runs all 18.
    source = write_example(tmp_path / "in", "v1")
    monkeypatch.setattr(paired, "PRESETS", ("dense-459",))
    monkeypatch.setattr(paired, "SEEDS", (42,))
    root = tmp_path / "study"
    assert paired.compare(source, split="groups-1", output=root)
    a, b = (load(root / f"dense-459-42-{plan}" / "run.json") for plan in ("v1", "v2"))
    assert a["checkpoint"]["initial_weights_sha256"] == b["checkpoint"]["initial_weights_sha256"]
    assert a["checkpoint"]["initial_weights_sha256"] == a["checkpoint"]["seeded_weights_sha256"]
    assert not list(root.rglob("initial.bin"))
    assert a["split_order_sha256"] == b["split_order_sha256"]
    assert a["plan_sha256"] != b["plan_sha256"]
    results = load(root / "results.json")
    assert results["protocol_sha256"] == digest(root / "protocol.json")
    summary = results["families"]["dense-459"]
    assert summary["candidate_seed"] is None
    assert summary["paired_count"] == 1
    assert sum(summary["seeds"][0]["change"].values()) == 5
    assert "validation_predictions" not in json.dumps(results)
    settings = {
        item["settings"]["plan"]: Settings.model_validate(item["settings"]) for item in (a, b)
    }
    record = root / "dense-459-42-v2" / "run.json"
    original = record.read_bytes()
    b["checkpoint"]["initial_weights_sha256"] = "f" * 64
    record.write_text(json.dumps(b), encoding="utf-8")
    with pytest.raises(ValueError, match="Different starting weights"):
        paired._measure(root, settings, list(range(5)), load(root / "protocol.json"), None)
    record.write_bytes(original)
    (root / "dense-459-42-v2" / "best.keras").write_bytes(b"corrupt")
    with pytest.raises(ValueError, match="Checkpoint changed"):
        paired._verified_checkpoint(
            root, Settings.model_validate(b["settings"]), load(root / "protocol.json")
        )


def test_failed_pair_never_disappears(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = write_example(tmp_path / "in", "v1")
    root = tmp_path / "study"
    seen: list[Settings] = []

    def fail(setting: Settings, *args: object) -> bool:
        assert (root / "protocol.json").exists()
        seen.append(setting)
        # A process claiming success without a valid checkpoint must also fail.
        return setting.seed != SEEDS[0] or setting.plan == "v2"

    monkeypatch.setattr(paired, "_launch", fail)
    assert not paired.compare(source, split="groups-1", output=root)
    report = load(root / "results.json")
    assert report["status"] == "incomplete"
    assert len(seen) == 18
    for family in PRESETS:
        summary = report["families"][family]
        assert summary["failed_pairs"] == 3 and summary["candidate_seed"] is None
        assert summary["seeds"][0]["failed_plans"] == ["v1"]
        assert summary["seeds"][1]["failed_stage"] == "pair-verification"


def test_cancellation_stops_grid(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = write_example(tmp_path / "in", "v1")
    root = tmp_path / "study"

    def cancel(*args: object) -> bool:
        raise Cancelled

    monkeypatch.setattr(paired, "_launch", cancel)
    with pytest.raises(Cancelled):
        paired.compare(source, split="groups-1", output=root)
    assert load(root / "results.json")["status"] == "cancelled"


def test_replay_review_binds_disjoint_groups_and_bytes(tmp_path: Path) -> None:
    data = audit(write_example(tmp_path / "in", "v1"), split="groups-1")
    replay = Replay.model_construct(diagnostic_sha256="a" * 64, purpose="development")
    generated = replay.model_copy(update={"purpose": "synthetic"})
    assert paired._review(data, generated, None) is None
    with pytest.raises(ValueError):
        paired._review(data, replay, None)
    data = replace(data, mode="development")
    with pytest.raises(ValueError):
        paired._review(data, generated, None)
    replay._sha256 = "b" * 64
    path = tmp_path / "review.json"
    review = {
        "format": "signlab-centering-replay-review/2",
        "role": "fresh-confirmation",
        "purpose": "development",
        "review_id": "review-1",
        "diagnostic_sha256": "a" * 64,
        "sidecar_sha256": "b" * 64,
        "signer_id": "other-signer",
        "session_id": "other-session",
        "recording_id": "other-recording",
    }
    path.write_text(json.dumps(review))
    assert paired._review(data, replay, path) == digest(path)
    with pytest.raises(ValueError):
        paired._review(data, replay, None)
    for changed in [
        {"signer_id": "signer-0"},
        {"session_id": "session-3"},
        {"recording_id": "recording-7"},
        {"signer_id": "unknown"},
        {"review_id": "unknown"},
        {"purpose": "sealed"},
        {"role": "detector-tuning"},
        {"role": "sealed"},
        {"diagnostic_sha256": "e" * 64},
        {"sidecar_sha256": "e" * 64},
    ]:
        path.write_text(json.dumps(review | changed))
        with pytest.raises(ValueError):
            paired._review(data, replay, path)


def rating(guesses: list[int]) -> dict[str, Any]:
    return validation(
        list(range(5)),
        {
            "validation_predictions": guesses,
            "val_accuracy": sum(k == v for k, v in enumerate(guesses)) / 5,
            "training_ms": 123,
            "validation_inference_ms": [1.0, 2.0, 3.0, 4.0, 5.0],
            "epoch": 1,
        },
    )


def test_per_sign_and_paired_outcomes() -> None:
    first = [0, 1, 1, 3, 4]
    second = [0, 0, 2, 3, 4]
    score = rating(first)
    assert score["accuracy"] == 0.8
    assert score["confusion"][2] == [0, 1, 0, 0, 0]
    assert score["recall"][LABELS[2]] == 0
    assert score["inference_p95_ms"] == 5
    assert changes(list(range(5)), first, second) == {"improved": 1, "regressed": 1, "unchanged": 3}
    with pytest.raises(ValueError):
        rating([0, 1, 2, 3, 5])


def test_selection_requires_complete_consistent_evidence() -> None:
    first, second = rating([0, 1, 1, 3, 4]), rating([0, 1, 2, 3, 4])
    pairs: list[dict[str, Any]] = [
        {"seed": s, "status": "succeeded", "v1": first, "v2": second} for s in SEEDS
    ]
    assert summarize(pairs, synthetic=False)["candidate_seed"] is None
    for row in pairs:
        row["replay"] = {
            "complete": True,
            **{
                k: dict.fromkeys(["idle", "movement", "extra", "missed"], 0)
                for k in ("v1", "v2", "original")
            },
            **{f"v2_vs_{k}": {"improved": 1, "regressed": 0} for k in ("original", "v1")},
        }
    summary = summarize(pairs, synthetic=False)
    assert summary["candidate_seed"] == 42
    assert summary["accuracy_change"]["mean"] == pytest.approx(0.2)
    assert summary["accuracy_change"]["sample_sd"] == 0
    assert summarize(pairs, synthetic=True)["candidate_seed"] is None
    assert summarize(pairs[:-1], synthetic=False)["candidate_seed"] is None
    pairs[0]["replay"]["v2"]["idle"] = 1
    assert summarize(pairs, synthetic=False)["candidate_seed"] is None
    pairs[0]["replay"]["v2"]["idle"] = 0
    pairs[0]["v2"] = rating([0, 0, 1, 3, 4])
    assert summarize(pairs, synthetic=False)["decision"] == "no-consistent-validation-gain"
