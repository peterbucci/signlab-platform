"""Replay a previously inspected #66 session after the validation decision is final."""

import json
from collections import Counter
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, ConfigDict

from signlab_worker.desktop_preprocessing import FloatArray, preprocess_desktop
from signlab_worker.training.eligibility import Audit, read_bounded
from signlab_worker.training.inputs import LABELS, UNKNOWN, Identifier, unique_fields
from signlab_worker.training.paired import DETECTOR, _review
from signlab_worker.training.paired_replay import Replay, _summary, load_replay
from signlab_worker.training.records import digest
from signlab_worker.training.registry import FAMILIES, preset, summary

from .metrics import SEEDS

_CONTROLS = ("idle", "movement")


class PriorReview(BaseModel):
    """Original #66 receipt. It cannot authorize a new confirmation."""

    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, hide_input_in_errors=True)
    format: Literal["signlab-centering-replay-review/1"]
    purpose: Literal["development"]
    review_id: Identifier
    diagnostic_sha256: str
    sidecar_sha256: str
    signer_id: Identifier
    session_id: Identifier
    recording_id: Identifier


def reviewed_session(review: Path, audit: Audit, pin: str) -> Replay:
    raw = read_bounded(review, 8192)
    if audit.mode != "development" or sha256(raw).hexdigest() != pin:
        raise ValueError("Unregistered diagnostic review")
    fields = json.loads(raw, object_pairs_hook=unique_fields)
    replay = load_replay(review.with_name("paired.json"))
    if fields["format"] == "signlab-centering-replay-review/1":
        # #66 predates reservation roles. Never infer a fresh role or bypass #25 reservations.
        prior = PriorReview.model_validate(fields)
        if (
            audit.reservations
            or replay.purpose != prior.purpose
            or prior.diagnostic_sha256 != replay.diagnostic_sha256
            or prior.sidecar_sha256 != replay.sha256
            or prior.review_id.casefold() in UNKNOWN
            or any(
                getattr(prior, k) in groups or getattr(prior, k).casefold() in UNKNOWN
                for k, groups in audit.groups.items()
            )
        ):
            raise ValueError("Unverified historical diagnostic")
    elif _review(audit, replay, review) != pin:
        raise ValueError("Replay review changed")
    return replay


def _score(family: str, snapshot: Path, inputs: FloatArray) -> tuple[list[int], list[float]]:
    import keras

    from signlab_worker.training.fit import score_clips

    if family == "mamba-v1":
        # Register the custom Keras layer before safe reload in this fresh process.
        from signlab_worker.training import selective  # noqa: F401

    keras.backend.clear_session()
    model = keras.saving.load_model(snapshot, compile=False, safe_mode=True)
    summary(model, preset(family))
    return score_clips(model, inputs, lambda: None)


def compare_replay(
    review: Path,
    checkpoints: dict[str, dict[int, tuple[Path, str]]],
    *,
    audit: Audit,
    review_sha256: str,
    detector_sha256: str,
) -> dict[str, Any]:
    """Use only verified validation checkpoints. Emit counts, never individual predictions."""
    if checkpoints.keys() != FAMILIES.keys() or any(
        runs.keys() != set(SEEDS) for runs in checkpoints.values()
    ):
        raise ValueError("Expected the complete validation grid")
    if audit.mode != "development" or digest(DETECTOR) != detector_sha256:
        raise ValueError("Expected the frozen development detector")
    replay = reviewed_session(review, audit, review_sha256)
    counts = Counter(a.cue for a in replay.attempts)
    if (
        counts != {**dict.fromkeys(LABELS, 10), **dict.fromkeys(_CONTROLS, 5)}
        or any(a.excluded or a.truncated for a in replay.attempts)
        or any(replay.missing.values())
    ):
        raise ValueError("Expected all 60 reviewed prompts")

    # Keep every complete clip, including extra guesses and control activations,
    # in the original detector order. A prompt without a clip remains a miss.
    clips = [clip for a in replay.attempts for clip in a.clips]
    inputs = np.empty((len(clips), 30, 126), dtype=np.float32)
    for i, clip in enumerate(clips):
        xyz = np.asarray(clip.xyz, dtype=np.float32).reshape(-1, 21, 3)
        inputs[i] = preprocess_desktop(xyz, version="v2")
    inputs.setflags(write=False)
    results: dict[str, dict[str, dict[str, object]]] = {}
    with TemporaryDirectory() as directory:
        snapshot = Path(directory) / "best.keras"
        for family in FAMILIES:
            results[family] = {}
            for seed in SEEDS:
                path, expected = checkpoints[family][seed]
                snapshot.write_bytes(read_bounded(path, 32 * 1024 * 1024))
                if digest(snapshot) != expected:
                    raise ValueError("Checkpoint changed during replay")
                labels, times = _score(family, snapshot, inputs)
                results[family][str(seed)], _ = _summary(replay, labels, times)

    controls = {}
    for cue in _CONTROLS:
        events = [len(a.clips) for a in replay.attempts if a.cue == cue]
        controls[cue] = {
            "prompts": len(events),
            "activated": sum(n > 0 for n in events),
            "activations": sum(events),
        }
    return {
        "format": "signlab-architecture-diagnostic/1",
        "role": "previously-inspected",
        "signs": sum(counts[label] for label in LABELS),
        "clips": len(clips),
        "controls": controls,
        "by_family": results,
    }
