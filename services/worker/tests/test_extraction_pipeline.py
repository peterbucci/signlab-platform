"""Exercise synchronized extraction and private storage using only generated recordings."""

from collections.abc import Callable, Iterator
from pathlib import Path

import numpy as np
import pytest
from signlab_storage import LocalStore, Source, StorageError

from signlab_worker.desktop_preprocessing import preprocess_desktop
from signlab_worker.extraction.audit import Audit, Clip, Inventory, audit
from signlab_worker.extraction.pipeline import load_clip, run_clip
from signlab_worker.extraction.runtime import RGB, decode, decoder_identity, synthetic_video
from signlab_worker.extraction.streams import Detections, FrameStamp, Hand, Kind, Point
from signlab_worker.extraction.views import primary_hand, synchronized

SPEC: dict[str, object] = {"schema": "synthetic-rgb/1"}
TIMES = [i * 33_000 + (i // 2) * 14_000 for i in range(12)]


def recording(root: Path, raw: bytes = b"frames") -> tuple[LocalStore, Audit, Clip]:
    base = root / "source"
    base.mkdir()
    (base / "generated.mp4").write_bytes(raw)
    store = LocalStore(root / "store")
    store.approve("test", base)
    source = Source(
        "generated.mp4",
        "recording",
        origin="synthetic",
        permission_id="grant",
        permitted_uses=("extraction",),
    )
    (registered,) = store.register("test", [source])
    clip = Clip(
        recording_id=registered.artifact.id,
        authorized=True,
        permission_id="grant",
        label="yes",
        signer_id="signer-a",
        session_id="session-b",
    )
    inventory = Inventory(
        format="signlab-extraction-inventory/1",
        purpose="synthetic",
        review_id="review",
        clips=(clip,),
    )
    return store, audit(store, inventory), clip


def frames(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    assert raw == b"frames"
    for i, when in enumerate(TIMES):
        yield FrameStamp(i, when), np.full((8, 8, 3), i, dtype=np.uint8)


class Detector:
    """Trace task calls independently from the pipeline's own counters."""

    def __init__(self, kind: Kind, *, fail: bool = False, empty: bool = False) -> None:
        self.kind = kind
        self.fail = fail
        self.empty = empty
        self.seen: list[tuple[FrameStamp, bytes]] = []
        self.closed = False
        self.spec: dict[str, object] = {
            "kind": kind,
            "schema": "synthetic-task/1",
            "task_sha256": "a" * 64 if kind == "hands" else "b" * 64,
            "runtime": {"version": "1"},
            "settings": {"threshold": 0.5},
        }

    def identity(self) -> dict[str, object]:
        return self.spec

    def detect(self, stamp: FrameStamp, rgb: RGB) -> Detections:
        self.seen.append((stamp, rgb.tobytes()))
        if self.fail and stamp.index == 1:
            raise RuntimeError("Synthetic task failed")
        if self.empty:
            return ()

        def points(x: float, count: int) -> tuple[Point, ...]:
            return tuple(
                Point(x + 0.002 * stamp.index, 0.1 + 0.01 * i, -0.001 * i, 0.9, 0.8)
                for i in range(count)
            )

        if self.kind == "pose":
            return points(0.5, 33)
        return Hand(points(0.2, 21), "left", 0.75), Hand(points(0.8, 21), "right", 0.9)

    def close(self) -> None:
        self.closed = True


def exercise(
    root: Path,
    raw: bytes,
    decode_source: Callable[[bytes], Iterator[tuple[FrameStamp, RGB]]],
    spec: dict[str, object],
) -> None:
    store, review, clip = recording(root, raw)
    decoded: list[tuple[FrameStamp, bytes]] = []
    passes = 0

    def trace(data: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
        nonlocal passes
        passes += 1
        for stamp, rgb in decode_source(data):
            decoded.append((stamp, rgb.tobytes()))
            yield stamp, rgb

    hands, pose = Detector("hands"), Detector("pose")
    first = run_clip(
        store, review, clip, {"hands": hands, "pose": pose}, decoder=trace, decoder_spec=spec
    )
    assert first.version and first.states == {"hands": "extracted", "pose": "extracted"}
    assert hands.closed and pose.closed
    assert hands.seen == pose.seen == decoded
    assert first.calls == {"hands": 12, "pose": 12}
    assert [stamp.time_us for stamp, _ in decoded] == TIMES
    entry = store.manifest(first.version)
    assert entry is not None
    links = entry.inputs["streams"]
    assert isinstance(links, dict) and set(links) == {"hands", "pose"}
    for version in links.values():
        asset = store.manifest(version)
        assert asset is not None
        source = asset.inputs["source"]
        assert isinstance(source, dict) and source == entry.inputs["source"]
        assert source["recording_id"] == clip.recording_id
        assert source["signer_id"] == clip.signer_id and source["session_id"] == clip.session_id
    streams = load_clip(store, first.version)
    both = synchronized(streams["hands"], streams["pose"], require_second_hand=True)
    assert both.xyz.shape == (12, 75, 3) and both.xyz[0].size == 225
    assert both.valid.shape == (12, 75) and both.valid.all()
    assert first.measurement.coverage["both_hands"] == 12
    assert first.measurement.coverage["mouth"] == 12
    hand = primary_hand(streams["hands"])
    assert preprocess_desktop(hand, version="v1").shape == (30, 126)
    assert preprocess_desktop(hand, version="v2").shape == (30, 126)

    a, b = Detector("hands"), Detector("pose")
    hit = run_clip(store, review, clip, {"pose": b, "hands": a}, decoder=trace, decoder_spec=spec)
    assert hit.version == first.version and hit.measurement.cached
    assert hit.states == {"hands": "cached", "pose": "cached"}
    assert a.seen == b.seen == [] and sum(hit.calls.values()) == 0
    assert passes == 1
    assert len(hands.seen) == len(pose.seen) == 12

    # Change only the pose model bytes. Keep the original private hand artifact by identity.
    replacement = Detector("pose")
    replacement.spec["task_sha256"] = "c" * 64
    changed = run_clip(
        store,
        review,
        clip,
        {"hands": Detector("hands"), "pose": replacement},
        decoder=trace,
        decoder_spec=spec,
    )
    assert changed.version and changed.calls == {"hands": 0, "pose": 12}
    updated = store.manifest(changed.version)
    assert updated is not None
    revised = updated.inputs["streams"]
    assert isinstance(revised, dict)
    assert revised["hands"] == links["hands"] and revised["pose"] != links["pose"]
    assert load_clip(store, first.version) == streams


def test_synchronized_reuse(tmp_path: Path) -> None:
    exercise(tmp_path, b"frames", frames, SPEC)


def test_native_synthetic_mp4_reuse(tmp_path: Path) -> None:
    pytest.importorskip("av")
    exercise(tmp_path, synthetic_video(), decode, decoder_identity())


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("runtime", {"version": "2"}),
        ("settings", {"threshold": 0.7}),
        ("schema", "synthetic-task/2"),
    ],
)
def test_only_pose_invalidated(tmp_path: Path, field: str, value: object) -> None:
    setup = recording(tmp_path)
    first = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=frames,
        decoder_spec=SPEC,
    )
    hands, pose = Detector("hands"), Detector("pose")
    pose.spec[field] = value
    changed = run_clip(*setup, {"hands": hands, "pose": pose}, decoder=frames, decoder_spec=SPEC)
    assert first.version and changed.version and first.version != changed.version
    assert changed.states == {"hands": "cached", "pose": "extracted"}
    assert not hands.seen and len(pose.seen) == 12
    assert (
        load_clip(setup[0], first.version)["hands"] == load_clip(setup[0], changed.version)["hands"]
    )


def test_failed_pose_retries_without_repeating_hands(tmp_path: Path) -> None:
    setup = recording(tmp_path)
    hands, pose = Detector("hands"), Detector("pose", fail=True)
    failed = run_clip(*setup, {"hands": hands, "pose": pose}, decoder=frames, decoder_spec=SPEC)
    assert failed.version is None and failed.measurement.failed
    assert failed.states == {"hands": "extracted", "pose": "failed"}
    assert len(hands.seen) == 12 and len(pose.seen) == 2
    assert hands.closed and pose.closed
    recovered = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert recovered.version and recovered.states == {"hands": "cached", "pose": "extracted"}
    assert recovered.calls == {"hands": 0, "pose": 12}
    assert set(load_clip(setup[0], recovered.version)) == {"hands", "pose"}


def test_no_detections_are_a_valid_stream(tmp_path: Path) -> None:
    setup = recording(tmp_path)
    out = run_clip(
        *setup, {"pose": Detector("pose", empty=True)}, decoder=frames, decoder_spec=SPEC
    )
    assert out.version and out.states == {"hands": "unrequested", "pose": "extracted"}
    streams = load_clip(setup[0], out.version)
    assert set(streams) == {"pose"}
    assert out.measurement.coverage["pose_frames"] == 12
    assert out.measurement.coverage["pose"] == 0
    assert all(not any(frame.valid) for frame in streams["pose"].frames)
    with pytest.raises(ValueError, match="Hands stream unavailable"):
        synchronized(None, streams["pose"])


def test_late_decoder_failure_never_caches_a_prefix(tmp_path: Path) -> None:
    def interrupted(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
        yield next(frames(raw))
        raise EOFError("Synthetic stream interrupted")

    setup = recording(tmp_path)
    out = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=interrupted,
        decoder_spec=SPEC,
    )
    assert out.measurement.decoded is False and out.version is None
    assert out.states == {"hands": "failed", "pose": "failed"}
    recovered = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert recovered.version and recovered.calls == {"hands": 12, "pose": 12}


def test_inconsistent_retry_timeline_cannot_publish(tmp_path: Path) -> None:
    def shifted(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
        for stamp, rgb in frames(raw):
            yield FrameStamp(stamp.index, stamp.time_us + 1), rgb

    setup = recording(tmp_path)
    initial = run_clip(*setup, {"hands": Detector("hands")}, decoder=frames, decoder_spec=SPEC)
    assert initial.version and initial.states["pose"] == "unrequested"
    streams = load_clip(setup[0], initial.version)
    assert set(streams) == {"hands"}
    with pytest.raises(ValueError, match="Pose stream unavailable"):
        synchronized(streams["hands"], None)
    bad = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=shifted,
        decoder_spec=SPEC,
    )
    assert bad.version is None and bad.states == {"hands": "cached", "pose": "failed"}
    corrected = run_clip(
        *setup,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert corrected.version and corrected.calls == {"hands": 0, "pose": 12}


def test_cached_data_cannot_bypass_review_or_integrity(tmp_path: Path) -> None:
    store, review, clip = recording(tmp_path)
    first = run_clip(
        store, review, clip, {"hands": Detector("hands")}, decoder=frames, decoder_spec=SPEC
    )
    assert first.version
    task = Detector("hands")
    forged = clip.model_copy(update={"signer_id": "another-signer"})
    with pytest.raises(ValueError):
        run_clip(store, review, forged, {"hands": task}, decoder=frames, decoder_spec=SPEC)
    (tmp_path / "source" / "generated.mp4").write_bytes(b"edited")
    with pytest.raises(StorageError, match="changed"):
        run_clip(store, review, clip, {"hands": task}, decoder=frames, decoder_spec=SPEC)
    with pytest.raises(StorageError, match="changed"):
        load_clip(store, first.version)
    assert not task.seen
