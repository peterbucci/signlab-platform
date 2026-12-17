"""Only generated clips are decoded. Asset-backed smoke runs require the extraction extra."""

import hashlib
import json
import os
from contextlib import nullcontext
from fractions import Fraction
from importlib.util import find_spec
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from signlab_worker.extraction import runtime
from signlab_worker.extraction.streams import FrameStamp, Hand, Point

_ASSETS = Path(__file__).resolve().parents[3] / "artifacts/mediapipe"


def _require(available: bool) -> None:
    if not available:
        if os.environ.get("SIGNLAB_REQUIRE_NATIVE") == "1":
            pytest.fail("Missing native dependency or pinned model")
        pytest.skip("Install the extraction extra and stage verified task assets as needed")


def test_native_video() -> None:
    _require(find_spec("av") is not None)
    clips = {runtime.synthetic_video(tint=i) for i in range(5)}
    raw = runtime.synthetic_video()
    assert len(clips) == 5 and raw in clips
    identity = runtime.decoder_identity()
    assert identity["schema"] == "signlab-mp4-rgb/2"
    assert identity["av"] == "18.1.0"
    assert json.loads(json.dumps(identity)) == identity
    rows = list(runtime.decode(raw))
    assert [stamp for stamp, _ in rows] == [
        FrameStamp(i, i // 2 * 80_000 + i % 2 * 33_000) for i in range(12)
    ]
    assert all(rgb.shape == (96, 128, 3) and not rgb.flags.writeable for _, rgb in rows)
    # The generated red block moves right. Detect accidental mirroring or RGB reversal.
    assert rows[0][1][32, 10, 0] > 150 > rows[-1][1][32, 10, 0]
    assert rows[0][1][32, 10, 2] < 64
    with pytest.raises((ValueError, OSError, EOFError)):
        list(runtime.decode(raw[: len(raw) // 2]))
    unknown = raw.replace(b"esds", b"zzzz").replace(b"mp4v", b"zzzz")
    with pytest.raises(ValueError):
        list(runtime.decode(unknown))


@pytest.mark.parametrize("groups", [1, 2])
def test_native_mp4_edit_list_uses_only_presented_frames(groups: int) -> None:
    _require(find_spec("av") is not None)
    av = runtime._av()
    raw = runtime.synthetic_video()
    edited = BytesIO()
    # Remux one or two keyframe groups. Shift the final group back 80 ms, trimming
    # its first two frames and, when present, the entire preceding group.
    with av.open(edited, mode="w", format="mp4") as target:
        for i in range(groups):
            with av.open(BytesIO(raw)) as source:
                track = source.streams.video[0]
                if i == 0:
                    output = target.add_stream_from_template(track)
                shift = round(Fraction(80 + (groups - 1 - i) * 480, 1000) / track.time_base)
                for packet in source.demux(track):
                    if packet.size:
                        packet.dts -= shift
                        packet.pts -= shift
                        packet.stream = output
                        target.mux(packet)
    with av.open(BytesIO(edited.getvalue())) as source:
        track = source.streams.video[0]
        packets = [packet for packet in source.demux(track) if packet.size]
        assert track.frames == 12 * groups
        assert len(packets) == 12
        assert sum(p.is_discard for p in packets) == 2
    rows = list(runtime.decode(edited.getvalue()))
    original = list(runtime.decode(raw))[2:]
    assert len(rows) == len(original) == 10
    for (stamp, rgb), (before, pixels) in zip(rows, original, strict=True):
        assert stamp == FrameStamp(before.index - 2, before.time_us - 80_000)
        np.testing.assert_array_equal(rgb, pixels)


def test_native_hands_and_pose() -> None:
    _require(find_spec("av") is not None and find_spec("mediapipe") is not None)
    hand_file = _ASSETS / "hand_landmarker.task"
    pose_file = _ASSETS / "pose_landmarker_lite.task"
    _require(hand_file.is_file() and pose_file.is_file())
    hands = runtime.MediaPipeTask("hands", hand_file.read_bytes())
    pose = runtime.MediaPipeTask("pose", pose_file.read_bytes())
    calls = 0
    try:
        for stamp, rgb in runtime.decode(runtime.synthetic_video()):
            assert hands.detect(stamp, rgb) == ()
            assert pose.detect(stamp, rgb) == ()
            calls += 1
    finally:
        hands.close()
        pose.close()
    assert calls == 12


def test_decode_uses_pts_or_rejects_incomplete_timeline(monkeypatch: pytest.MonkeyPatch) -> None:
    rgb = np.zeros((2, 3, 3), dtype=np.uint8)
    frame = SimpleNamespace(
        time_base=Fraction(1, 90_000),
        pts=-91,
        is_corrupt=False,
        rotation=90,
        to_ndarray=lambda **kwargs: rgb,
    )
    track = SimpleNamespace(frames=1, codec_context=SimpleNamespace())
    # The frame is buffered until the final empty demux packet flushes the codec.
    packet = SimpleNamespace(size=50, is_discard=False, is_corrupt=False, decode=list)
    flush = SimpleNamespace(size=0, is_discard=False, is_corrupt=False, decode=lambda: [frame])
    source = SimpleNamespace(
        streams=SimpleNamespace(video=[track]), demux=lambda stream: [packet, flush]
    )
    av = SimpleNamespace(
        open=lambda *args, **kwargs: nullcontext(source), error=SimpleNamespace(FFmpegError=OSError)
    )
    monkeypatch.setattr(runtime, "_av", lambda: av)
    ((stamp, oriented),) = list(runtime.decode(b"synthetic"))
    assert stamp == FrameStamp(0, -1011)
    assert oriented.shape == (3, 2, 3)
    track.frames = 2
    with pytest.raises(ValueError, match="incomplete video"):
        list(runtime.decode(b"synthetic"))
    track.frames = 1
    packet.is_corrupt = True
    with pytest.raises(ValueError, match="Corrupt video packet"):
        list(runtime.decode(b"synthetic"))
    packet.is_corrupt = False
    packet.is_discard = True
    with pytest.raises(ValueError, match="incomplete video"):
        list(runtime.decode(b"synthetic"))
    packet.is_discard = False
    frame.pts = None
    with pytest.raises(ValueError, match="timestamp"):
        list(runtime.decode(b"synthetic"))


def test_pins_are_checked_before_creating_native_tasks() -> None:
    with pytest.raises(ValueError, match="Unverified"):
        runtime.MediaPipeTask("hands", b"wrong model")
    with pytest.raises(ValueError, match="Unverified"):
        runtime.MediaPipeTask("pose", b"wrong model")


def test_native_task_clock_and_result_bridge(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lock = json.loads(runtime.TASK_LOCK.read_bytes())
    for asset in lock["tasks"]:
        fake = asset["task_kind"].encode()
        asset.update(sha256="sha256:" + hashlib.sha256(fake).hexdigest(), size_bytes=len(fake))
    path = tmp_path / "lock.json"
    path.write_text(json.dumps(lock), encoding="utf-8")
    monkeypatch.setattr(runtime, "TASK_LOCK", path)
    inputs: list[tuple[str, int]] = []
    closed: list[str] = []
    pixel = np.zeros((2, 2, 3), dtype=np.uint8)
    point = SimpleNamespace(x=0.6, y=0.3, z=-0.4, visibility=0.9, presence=0.8)
    hand = SimpleNamespace(
        hand_landmarks=[[point] * 21, [point] * 21],
        handedness=[[SimpleNamespace(category_name="Left", score=0.91)], []],
    )
    pose = SimpleNamespace(pose_landmarks=[[point] * 33])

    class Detector:
        def __init__(self, options: SimpleNamespace) -> None:
            assert options.running_mode == "VIDEO"
            self.name = options.base_options.model_asset_buffer.decode()
            if self.name == "hand_landmarker":
                assert options.num_hands == 2
            else:
                assert options.num_poses == 1 and not options.output_segmentation_masks

        def detect_for_video(self, image: SimpleNamespace, ms: int) -> SimpleNamespace:
            assert image.data is pixel and image.image_format == "SRGB"
            inputs.append((self.name, ms))
            return hand if self.name == "hand_landmarker" else pose

        def close(self) -> None:
            closed.append(self.name)

    class BaseOptions(SimpleNamespace):
        Delegate = SimpleNamespace(CPU="CPU")

    detector = SimpleNamespace(create_from_options=Detector)
    vision = SimpleNamespace(
        RunningMode=SimpleNamespace(VIDEO="VIDEO"),
        HandLandmarker=detector,
        HandLandmarkerOptions=SimpleNamespace,
        PoseLandmarker=detector,
        PoseLandmarkerOptions=SimpleNamespace,
    )
    mp = SimpleNamespace(
        __version__="1.0.1",
        tasks=SimpleNamespace(BaseOptions=BaseOptions, vision=vision),
        Image=SimpleNamespace,
        ImageFormat=SimpleNamespace(SRGB="SRGB"),
    )
    monkeypatch.setattr(runtime, "import_module", lambda name: mp)
    hands = runtime.MediaPipeTask("hands", b"hand_landmarker")
    body = runtime.MediaPipeTask("pose", b"pose_landmarker")
    assert hands.identity()["task_sha256"] != body.identity()["task_sha256"]
    assert json.loads(json.dumps(hands.identity())) == hands.identity()
    times = [-2000, -1600, 39001, 200000, 200000, 0]
    for i, us in enumerate(times):
        stamp = FrameStamp(i, us)
        a, b = hands.detect(stamp, pixel)
        points = body.detect(stamp, pixel)
        assert isinstance(a, Hand) and a.side == "left" and a.confidence == 0.91
        assert isinstance(b, Hand) and b.side is None and b.confidence is None
        assert points == (Point(0.6, 0.3, -0.4, 0.9, 0.8),) * 33
        assert a.points == points[:21]
    assert inputs == [
        (name, ms) for ms in [0, 1, 41, 0, 0, 0] for name in ("hand_landmarker", "pose_landmarker")
    ]
    pose.pose_landmarks = []
    assert body.detect(FrameStamp(6, 33_000), pixel) == ()
    pose.pose_landmarks = [[point] * 32]
    with pytest.raises(ValueError, match="Incomplete"):
        body.detect(FrameStamp(7, 66_000), pixel)
    for task in hands, body:
        task.close()
        task.close()
    assert closed == ["hand_landmarker", "pose_landmarker"] * 4
    mp.__version__ = "different"
    with pytest.raises(RuntimeError, match="runtime"):
        hands.detect(FrameStamp(0, 0), pixel)
