"""Pair fresh CPU predictions with the original #64 browser replay on frozen clips."""

import hashlib
import json
import math
import statistics
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any, Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr

from signlab_worker.desktop_preprocessing import DesktopVersion, preprocess_desktop

from .eligibility import read_bounded
from .graphs import PRESETS
from .inputs import LABELS
from .records import ROOT

_MAX_BYTES = 64 * 1024 * 1024
_MAX_FRAMES = 28_800  # #64: 60 prompts, 8 seconds per prompt, 60 camera samples/s.
_MAX_FLOAT = float(np.finfo(np.float32).max)
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
FrameId = Annotated[int, Field(ge=0, lt=2**53)]
Coordinate = Annotated[float, Field(ge=-_MAX_FLOAT, le=_MAX_FLOAT)]
Observation = Annotated[tuple[Coordinate, ...], Field(min_length=63, max_length=63)]
Milliseconds = Annotated[float, Field(ge=0)]


class _Record(BaseModel):
    model_config = ConfigDict(strict=True, frozen=True, extra="forbid", allow_inf_nan=False)


class _Prediction(_Record):
    label: str
    score: float = Field(ge=0, le=1)
    inference_ms: Milliseconds


class _Clip(_Record):
    seq: tuple[FrameId, ...] = Field(min_length=10, max_length=528)
    time_us: tuple[FrameId, ...] = Field(min_length=10, max_length=528)
    xyz: tuple[Observation, ...] = Field(min_length=10, max_length=528)
    predictions: dict[str, _Prediction]


class _Attempt(_Record):
    number: int = Field(ge=1, le=60)
    cue: str
    truncated: bool
    excluded: bool
    clips: tuple[_Clip, ...]


class Replay(_Record):
    """Private, development-only coordinates exported by the verified browser replay."""

    format: Literal["signlab-paired-replay/1"]
    purpose: Literal["development", "synthetic"]
    diagnostic_sha256: Digest
    detector: Literal["signlab-desktop-detection/1"]
    originals: dict[str, Digest]
    attempts: tuple[_Attempt, ...] = Field(min_length=1, max_length=60)
    missing: dict[str, Annotated[int, Field(ge=0, le=60)]]
    _sha256: str = PrivateAttr()

    @property
    def sha256(self) -> str:
        return self._sha256


def _originals() -> dict[str, str]:
    catalog = json.loads((ROOT / "apps/demo/resources/comparison-models-v1.json").read_bytes())
    hashes: dict[str, str] = {}
    for preset in PRESETS:
        row = catalog["desktop-" + preset.split("-")[0]]
        if (
            row["preprocessing"] != "signlab-desktop-preprocessing/1"
            or row["decisionPolicy"] != "first-maximum/1"
            or row["labels"] != [label.replace(" ", "_") for label in LABELS]
        ):
            raise ValueError("Unsupported original model policy")
        hashes[preset] = row["sha256"].removeprefix("sha256:")
    return hashes


def load_replay(path: Path) -> Replay:
    """Check the browser checkpoint identities and the frozen observation order."""
    raw = read_bounded(path, _MAX_BYTES)
    replay = Replay.model_validate_json(raw)
    if replay.originals != _originals():
        raise ValueError("Mismatched original checkpoints")
    if (
        replay.missing.keys() != {"signs", "idle", "movement"}
        or len(replay.attempts) + sum(replay.missing.values()) > 60
    ):
        raise ValueError("Invalid replay coverage")
    last_attempt = 0
    last_seq = last_time = -1
    samples = 0
    for attempt in replay.attempts:
        if attempt.number <= last_attempt or attempt.cue not in (*LABELS, "idle", "movement"):
            raise ValueError("Invalid replay attempt order or cue")
        last_attempt = attempt.number
        for clip in attempt.clips:
            if clip.predictions.keys() != replay.originals.keys() or any(
                prediction.label not in LABELS for prediction in clip.predictions.values()
            ):
                raise ValueError("Missing or unknown reference prediction")
            samples += len(clip.seq)
            if len(clip.seq) != len(clip.xyz) or samples > _MAX_FRAMES:
                raise ValueError("Invalid replay frame count")
            for seq, time in zip(clip.seq, clip.time_us, strict=True):
                if seq <= last_seq or time <= last_time:
                    raise ValueError("Reused or unordered replay frames")
                last_seq, last_time = seq, time
    replay._sha256 = hashlib.sha256(raw).hexdigest()
    return replay


class _Scores(_Record):
    sidecar_sha256: Digest
    plan: DesktopVersion
    preset: str
    predictions: list[Annotated[int, Field(ge=0, lt=len(LABELS))]]
    inference_ms: list[Milliseconds]


def evaluate_replay(
    replay: Replay, model: Any, plan: DesktopVersion, check: Callable[[], None]
) -> dict[str, object]:
    """Run the selected checkpoint after safe reload. Never redetect or trim a clip."""
    from .fit import score_clips

    preset = model.name.replace("_", "-")
    if preset not in PRESETS:
        raise ValueError("Unknown replay model")
    clips = [clip for attempt in replay.attempts for clip in attempt.clips]
    inputs = np.empty((len(clips), 30, 126), dtype=np.float32)
    for index, clip in enumerate(clips):
        check()
        observations = np.asarray(clip.xyz, dtype=np.float32).reshape(-1, 21, 3)
        inputs[index] = preprocess_desktop(observations, version=plan)
    predictions, times = score_clips(model, inputs, check)
    return _Scores(
        sidecar_sha256=replay.sha256,
        plan=plan,
        preset=preset,
        predictions=predictions,
        inference_ms=times,
    ).model_dump()


def _summary(
    replay: Replay, labels: list[int], times: list[float]
) -> tuple[dict[str, object], list[bool]]:
    # A second prediction never fills an unavailable first prediction. Count all
    # visible control activations, including later complete clips after a gap.
    controls = {"idle": 0, "movement": 0}
    by_sign: dict[str, dict[str, object]] = {}
    guesses: dict[str, list[str | None]] = {label: [] for label in LABELS}
    extras = dict.fromkeys(LABELS, 0)
    correct: list[bool] = []
    offset = 0
    for attempt in replay.attempts:
        cue = attempt.cue
        count = len(attempt.clips)
        if cue in controls:
            controls[cue] += count
        elif not attempt.excluded:
            first = LABELS[labels[offset]] if count else None
            guesses[cue].append(first)
            correct.append(first == cue)
            extras[cue] += max(0, count - 1)
        offset += count
    missed = 0
    for sign, values in guesses.items():
        hits = values.count(sign)
        misses = values.count(None)
        missed += misses
        by_sign[sign] = {
            "attempts": len(values),
            "correct": hits,
            "wrong": len(values) - hits - misses,
            "missed": misses,
            "extra": extras[sign],
            "confusion": {label: values.count(label) for label in LABELS},
        }
    return {
        "correct": sum(correct),
        "wrong": len(correct) - sum(correct) - missed,
        "missed": missed,
        "extra": sum(extras.values()),
        **controls,
        "by_sign": by_sign,
        "inference_ms": {
            "count": len(times),
            "median": statistics.median(times) if times else None,
            "p95": sorted(times)[math.ceil(0.95 * len(times)) - 1] if times else None,
        },
    }, correct


def _changes(before: list[bool], after: list[bool]) -> dict[str, int]:
    delta = [b - a for a, b in zip(before, after, strict=True)]
    return {
        "improved": delta.count(1),
        "regressed": delta.count(-1),
        "unchanged": delta.count(0),
    }


def compare_replay(
    replay: Replay, preset: str, v1: dict[str, object], v2: dict[str, object]
) -> dict[str, object]:
    """Compare in attempt order and publish counts only. Browser and CPU times differ."""
    if preset not in PRESETS:
        raise ValueError("Unknown replay preset")
    saved = [clip.predictions[preset] for item in replay.attempts for clip in item.clips]
    original, baseline = _summary(
        replay, [LABELS.index(p.label) for p in saved], [p.inference_ms for p in saved]
    )
    original["runtime"] = "browser-wasm"

    def arm(raw: dict[str, object], plan: DesktopVersion) -> tuple[dict[str, object], list[bool]]:
        result = _Scores.model_validate(raw)
        if (
            result.sidecar_sha256 != replay.sha256
            or result.preset != preset
            or result.plan != plan
            or len(result.predictions) != len(saved)
            or len(result.inference_ms) != len(saved)
        ):
            raise ValueError("Mismatched paired replay")
        summary, correct = _summary(replay, result.predictions, result.inference_ms)
        summary["runtime"] = "keras-cpu"
        return summary, correct

    first, a = arm(v1, "v1")
    second, b = arm(v2, "v2")
    excluded = sum(item.excluded for item in replay.attempts)
    truncated = sum(item.truncated for item in replay.attempts)
    represented = {a.cue for a in replay.attempts if a.clips or a.cue in ("idle", "movement")}
    return {
        "complete": not (truncated or excluded or sum(replay.missing.values()))
        and represented == {*LABELS, "idle", "movement"},
        "matched": len(baseline),
        "excluded": excluded,
        "truncated": truncated,
        "missing": replay.missing,
        "original": original,
        "v1": first,
        "v2": second,
        "v1_vs_original": _changes(baseline, a),
        "v2_vs_original": _changes(baseline, b),
        "v2_vs_v1": _changes(a, b),
    }
