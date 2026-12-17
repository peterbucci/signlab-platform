"""Invented prompts and model bytes for the diagnostic-only replay."""

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from signlab_worker.comparison import diagnostic
from signlab_worker.comparison.metrics import SEEDS
from signlab_worker.desktop_preprocessing import FloatArray, preprocess_desktop
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.paired import DETECTOR
from signlab_worker.training.paired_replay import _originals
from signlab_worker.training.records import digest
from signlab_worker.training.registry import FAMILIES
from signlab_worker.training.splits import Reservation


@pytest.fixture
def session(tmp_path: Path) -> dict[str, Any]:
    source = write_example(tmp_path / "fixture", "v2")
    reviewed = replace(audit(source, split="groups-1"), mode="development")
    originals = _originals()
    attempts = []
    start = 0
    for index, cue in enumerate((*LABELS * 10, *("idle", "movement") * 5)):
        # Miss the first prompt. Add a second prediction on "no" and two on one control.
        count = {0: 0, 1: 2, 51: 2}.get(index, int(cue in LABELS))
        clips = []
        for _ in range(count):
            seq = list(range(start, start + 10))
            clips.append(
                {
                    "seq": seq,
                    "time_us": [n * 33000 for n in seq],
                    "xyz": np.random.default_rng(start).random((10, 63)).tolist(),
                    "predictions": {
                        p: {"label": "yes", "score": 0.9, "inference_ms": 1.0} for p in originals
                    },
                }
            )
            start += 10
        attempts.append(
            {"number": index + 1, "cue": cue, "clips": clips, "excluded": False, "truncated": False}
        )
    replay = tmp_path / "paired.json"
    review = tmp_path / "review.json"
    replay.write_bytes(
        json.dumps(
            {
                "format": "signlab-paired-replay/1",
                "purpose": "development",
                "diagnostic_sha256": "a" * 64,
                "detector": "signlab-desktop-detection/1",
                "originals": originals,
                "missing": {"signs": 0, "idle": 0, "movement": 0},
                "attempts": attempts,
            }
        ).encode()
    )
    review.write_bytes(
        json.dumps(
            {
                "format": "signlab-centering-replay-review/2",
                "role": "fresh-confirmation",
                "purpose": "development",
                "review_id": "review-guided",
                "diagnostic_sha256": "a" * 64,
                "sidecar_sha256": digest(replay),
                "signer_id": "other-signer",
                "session_id": "other-session",
                "recording_id": "other-recording",
            }
        ).encode()
    )
    checkpoints: dict[str, dict[int, tuple[Path, str]]] = {}
    for family in FAMILIES:
        checkpoints[family] = {}
        for seed in SEEDS:
            path = tmp_path / f"{family}-{seed}.keras"
            path.write_bytes(f"{family}-{seed}".encode())
            checkpoints[family][seed] = path, digest(path)
    return {
        "review": review,
        "checkpoints": checkpoints,
        "audit": reviewed,
        "review_sha256": digest(review),
        "detector_sha256": digest(DETECTOR),
    }


def test_unchanged_v2_clips_and_all_controls(
    session: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    first = np.random.default_rng(0).random((10, 21, 3)).astype(np.float32)
    features = preprocess_desktop(first, version="v2")
    seen = []

    def fake(family: str, snapshot: Path, inputs: FloatArray) -> tuple[list[int], list[float]]:
        assert inputs.shape == (52, 30, 126) and not inputs.flags.writeable
        np.testing.assert_array_equal(inputs[0], features)
        seen.append(snapshot.read_bytes().decode())
        return [0, 1] + [0] * 50, [1.0] * 52

    monkeypatch.setattr(diagnostic, "_score", fake)
    result = diagnostic.compare_replay(**session)
    assert seen == [f"{family}-{seed}" for family in FAMILIES for seed in SEEDS]
    assert result["controls"] == {
        "idle": {"prompts": 5, "activated": 0, "activations": 0},
        "movement": {"prompts": 5, "activated": 1, "activations": 2},
    }
    assert result["signs"] == 50 and result["clips"] == 52
    row = result["by_family"]["mamba-v1"]["42"]
    assert (row["correct"], row["wrong"], row["missed"], row["extra"]) == (9, 40, 1, 1)
    assert row["by_sign"]["no"]["correct"] == 0
    assert all(
        k not in json.dumps(result) for k in ("xyz", "predictions", "other-signer", "sha256")
    )


def test_prior_review_supports_only_pinned_diagnostics(session: dict[str, Any]) -> None:
    path = session["review"]
    fields = json.loads(path.read_bytes())
    fields.pop("role")
    fields["format"] = "signlab-centering-replay-review/1"
    path.write_text(json.dumps(fields))
    pin = digest(path)
    source = session["audit"]
    assert len(diagnostic.reviewed_session(path, source, pin).attempts) == 60
    with pytest.raises(ValueError, match="Unregistered"):
        diagnostic.reviewed_session(path, source, session["review_sha256"])

    reserved = Reservation(
        role="sealed",
        signer_id="other-signer",
        session_id="other-session",
        recording_id="other-recording",
        sha256="a" * 64,
    )
    with pytest.raises(ValueError, match="historical"):
        diagnostic.reviewed_session(path, replace(source, reservations=(reserved,)), pin)
    source.groups["signer_id"].add(fields["signer_id"])
    with pytest.raises(ValueError, match="historical"):
        diagnostic.reviewed_session(path, source, pin)


@pytest.mark.parametrize(
    "change", ["detector", "review", "packet", "overlap", "grid", "weights", "coverage"]
)
def test_reject_before_scoring(
    session: dict[str, Any], monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    monkeypatch.setattr(diagnostic, "_score", lambda *args: pytest.fail("unexpected prediction"))
    family = session["checkpoints"][next(iter(FAMILIES))]
    review = session["review"]
    packet = review.with_name("paired.json")
    if change == "detector":
        session["detector_sha256"] = "b" * 64
    elif change == "review":
        session["review_sha256"] = "b" * 64
        monkeypatch.setattr(
            diagnostic, "load_replay", lambda path: pytest.fail("unregistered session")
        )
    elif change == "packet":
        packet.write_bytes(packet.read_bytes() + b"\n")
    elif change == "overlap":
        session["audit"].groups["signer_id"].add("other-signer")
    elif change == "grid":
        del family[SEEDS[0]]
    elif change == "weights":
        family[SEEDS[0]][0].write_bytes(b"changed")
    else:
        data = json.loads(packet.read_bytes())
        data["attempts"][0]["truncated"] = True
        packet.write_bytes(json.dumps(data).encode())
        review.write_bytes(
            json.dumps(
                {**json.loads(review.read_bytes()), "sidecar_sha256": digest(packet)}
            ).encode()
        )
        session["review_sha256"] = digest(review)
    with pytest.raises(ValueError):
        diagnostic.compare_replay(**session)
