"""Only generated video and placeholder source metadata cross the archive boundary."""

import hashlib
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import pytest
from signlab_storage import LocalStore, StorageError

from signlab_worker.extraction.pipeline import Decoder, publish_index, read_index
from signlab_worker.extraction.popsign_clip import reopen, track
from signlab_worker.extraction.runtime import RGB, decode, decoder_identity, synthetic_video
from signlab_worker.extraction.streams import Detections, FrameStamp, Hand, Kind, Point
from signlab_worker.extraction.views import synchronized

RAW = b"temporary-video-bytes-never-for-storage"
SPEC: dict[str, object] = {"schema": "synthetic/1"}


def source(raw: bytes = RAW) -> dict[str, object]:
    return {
        "recording_id": "1" * 64,
        "sha256": hashlib.sha256(raw).hexdigest(),
        "archive_sha256": "2" * 64,
        "size_bytes": len(raw),
        "signer_id": "participant_" + "3" * 32,
        "session_id": None,
        "label": "thank you",
        "split": "val",
        "permission_id": "popsign-cc-by-4",
        "purpose": "extraction-only",
        "origin": "licensed",
    }


def frames(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    assert raw == RAW
    for i in range(3):
        yield FrameStamp(i, 30_000 * i), np.full((3, 2, 3), i, dtype=np.uint8)


class Detector:
    def __init__(self, kind: Kind, *, fail: bool = False, model: str = "a") -> None:
        self.kind = kind
        self.fail = fail
        self.model = model
        self.closed = False
        self.calls = 0

    def identity(self) -> dict[str, object]:
        return {
            "schema": "synthetic/1",
            "kind": self.kind,
            "task_sha256": self.model * 64,
            "runtime": "fake",
            "settings": {},
        }

    def detect(self, stamp: FrameStamp, rgb: RGB) -> Detections:
        self.calls += 1
        if self.fail and stamp.index == 1:
            raise RuntimeError("Generated failure")
        point = Point(0.2, 0.5, 0.0)
        return (Hand((point,) * 21),) if self.kind == "hands" else (point,) * 33

    def close(self) -> None:
        self.closed = True


def run(store: LocalStore, hands: Detector, pose: Detector, decoder: Decoder = frames) -> str:
    return track(
        store, source(), RAW, {"hands": hands, "pose": pose}, decoder=decoder, decoder_spec=SPEC
    )


def test_archive_member_round_trip_without_raw_media(tmp_path: Path) -> None:
    pytest.importorskip("av")
    raw = synthetic_video()
    store = LocalStore(tmp_path)
    new = track(
        store,
        source(raw),
        raw,
        {"hands": Detector("hands"), "pose": Detector("pose")},
        decoder=decode,
        decoder_spec=decoder_identity(),
    )
    meta, streams = reopen(LocalStore(tmp_path), new)
    assert meta == source(raw)
    assert synchronized(streams["hands"], streams["pose"]).xyz.shape == (12, 75, 3)
    assert not list(tmp_path.glob("source-*"))
    assert all(raw not in path.read_bytes() for path in tmp_path.rglob("*") if path.is_file())


def test_partial_retry_then_reuse_and_changes(tmp_path: Path) -> None:
    store = LocalStore(tmp_path)
    hands, pose = Detector("hands"), Detector("pose", fail=True)
    with pytest.raises(ValueError, match="pair"):
        run(store, hands, pose)
    assert hands.closed and pose.closed
    assert len(list(tmp_path.glob("*/manifest.json"))) == 1

    def shifted(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
        for stamp, rgb in frames(raw):
            yield FrameStamp(stamp.index, stamp.time_us + 1), rgb

    with pytest.raises(ValueError, match="timelines"):
        run(store, Detector("hands"), Detector("pose"), shifted)
    hands, pose = Detector("hands"), Detector("pose")
    first = run(store, hands, pose)
    assert hands.calls == 0 and pose.calls == 3
    hands, pose = Detector("hands"), Detector("pose")
    assert run(store, hands, pose) == first
    assert hands.calls == pose.calls == 0
    replacement = Detector("pose", model="b")
    assert run(store, hands, replacement) != first
    assert hands.calls == 0 and replacement.calls == 3


def test_requires_both_streams(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="both tasks"):
        track(
            LocalStore(tmp_path),
            source(),
            RAW,
            {"hands": Detector("hands")},
            decoder=frames,
            decoder_spec=SPEC,
        )
    assert not list(tmp_path.iterdir())


def test_no_incomplete_decode_or_forged_and_corrupt_assets(tmp_path: Path) -> None:
    def broken(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
        yield from frames(raw)
        raise EOFError("Generated failure")

    store = LocalStore(tmp_path)
    with pytest.raises(ValueError, match="video"):
        run(store, Detector("hands"), Detector("pose"), broken)
    assert not list(tmp_path.glob("*/manifest.json"))
    version = run(store, Detector("hands"), Detector("pose"))
    index = read_index(store, version, "signlab-popsign-clip/1")
    forged = publish_index(store, {**index, "source": {**source(), "label": "hello"}})
    with pytest.raises(StorageError, match="invalid_source"):
        reopen(store, forged)
    refs = index["streams"]
    assert isinstance(refs, dict)
    (tmp_path / refs["hands"] / "data").write_bytes(b"damaged")
    with pytest.raises(StorageError, match="changed"):
        reopen(store, version)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("sha256", "0" * 64),
        ("size_bytes", len(RAW) + 1),
        ("permission_id", "unrelated"),
        ("origin", "participant"),
        ("purpose", "training"),
        ("session_id", "invented"),
        ("filename", "private.mp4"),
    ],
)
def test_strict_source_before_detection(tmp_path: Path, field: str, value: object) -> None:
    hands, pose = Detector("hands"), Detector("pose")
    with pytest.raises(ValueError):
        track(
            LocalStore(tmp_path),
            {**source(), field: value},
            RAW,
            {"hands": hands, "pose": pose},
            decoder=frames,
            decoder_spec=SPEC,
        )
    assert hands.calls == pose.calls == 0 and not list(tmp_path.iterdir())
