"""Local MP4 decoding and independently pinned CPU tasks for the offline worker."""

import hashlib
import json
import platform
from collections.abc import Iterator
from fractions import Fraction
from importlib import import_module
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from .streams import MAX_GAP_US, Detections, FrameStamp, Hand, Kind, Point

TASK_LOCK = (
    Path(__file__).resolve().parents[5]
    / "packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json"
)
RGB = NDArray[np.uint8]


def _av() -> Any:
    av = import_module("av")
    if av.__version__ != "18.1.0":
        raise RuntimeError("Unsupported video decoder")
    return av


def decoder_identity() -> dict[str, object]:
    av = _av()
    return {
        "schema": "signlab-mp4-rgb/2",
        "av": av.__version__,
        "libraries": {name: list(v) for name, v in av.library_versions.items()},
        "numpy": np.__version__,
        "platform": [platform.system(), platform.machine()],
        "settings": {
            "format": "mov",
            "channels": "rgb24",
            "timestamp": "native-pts-nearest-us",
            "edits": "decode-discard-preroll-check-presented-count",
            "orientation": "display-quarter-turns-no-mirroring",
            "threads": 1,
        },
    }


def decode(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    """Decode one self-contained video track in display order. Never synthesize PTS."""
    av = _av()
    try:
        yield from _frames(av, raw)
    except av.error.FFmpegError as error:
        raise ValueError("Cannot decode video") from error


def _open_mp4(av: Any, raw: bytes, *, ignore_edits: bool = False) -> Any:
    options = {
        "protocol_whitelist": "data",
        "enable_drefs": "0",
        "use_absolute_path": "0",
        "err_detect": "explode",
    }
    if ignore_edits:
        options["ignore_editlist"] = "1"
    return av.open(BytesIO(raw), mode="r", format="mov", options=options)


def _check_original_packets(av: Any, raw: bytes, expected: int) -> None:
    # A cut can omit entire groups of pictures before the first required keyframe.
    # Verify the original sample count without decoding a second time.
    with _open_mp4(av, raw, ignore_edits=True) as source:
        (track,) = source.streams.video
        packets = 0
        for packet in source.demux(track):
            if packet.is_corrupt or packet.is_discard:
                raise ValueError("Invalid original video packet")
            if packet.size:
                packets += 1
        if packets != expected or track.frames != expected:
            raise ValueError("Empty or incomplete video")


def _presented_frames(av: Any, raw: bytes) -> Iterator[Any]:
    """Decode dependencies but present only the frames selected by the MP4 edit list."""
    with _open_mp4(av, raw) as source:
        if len(source.streams.video) != 1:
            raise ValueError("Expected one video track")
        track = source.streams.video[0]
        if track.codec_context is None:
            raise ValueError("Unsupported video codec")
        track.codec_context.thread_count = 1
        packets = discarded = presented = 0
        for packet in source.demux(track):
            if packet.is_corrupt:
                raise ValueError("Corrupt video packet")
            if packet.size:
                packets += 1
                discarded += int(packet.is_discard)
            # Discard packets supply references. The empty flush packet releases
            # delayed frames. Both must reach the codec.
            for frame in packet.decode():
                presented += 1
                yield frame
        if (
            not presented
            or presented != packets - discarded
            or (track.frames and packets > track.frames)
        ):
            raise ValueError("Empty or incomplete video")
        if packets < track.frames:
            _check_original_packets(av, raw, track.frames)


def _frames(av: Any, raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    for count, frame in enumerate(_presented_frames(av, raw)):
        if frame.is_corrupt or frame.pts is None or not frame.time_base or frame.time_base < 0:
            raise ValueError("Missing native timestamp or corrupt frame")
        if frame.rotation % 90:
            raise ValueError("Unsupported source rotation")
        stamp = FrameStamp(count, round(frame.pts * frame.time_base * 1_000_000))
        rgb = np.ascontiguousarray(
            np.rot90(frame.to_ndarray(format="rgb24"), frame.rotation // 90), dtype=np.uint8
        )
        rgb.flags.writeable = False
        yield stamp, rgb


def synthetic_video(tint: int = 0) -> bytes:
    """A deterministic, camera-free MP4 with alternating 33 ms and 47 ms intervals."""
    if not 0 <= tint <= 7:
        raise ValueError("Invalid synthetic tint")
    av = _av()
    data = BytesIO()
    time_base = Fraction(1, 1000)
    with av.open(data, mode="w", format="mp4") as target:
        stream = target.add_stream("mpeg4", rate=30)
        stream.width, stream.height = 128, 96
        stream.pix_fmt = "yuv420p"
        stream.time_base = stream.codec_context.time_base = time_base
        stream.codec_context.thread_count = 1
        for i in range(12):
            rgb = np.zeros((96, 128, 3), dtype=np.uint8)
            rgb[:, :, 1] = tint * 20
            rgb[16:64, 4 * i : 4 * i + 32] = (225, 38, 14)
            frame = av.VideoFrame.from_ndarray(rgb, format="rgb24")
            frame.pts = i * 33 + (i // 2) * 14
            frame.time_base = time_base
            target.mux(stream.encode(frame))
        target.mux(stream.encode(None))
    return data.getvalue()


def _points(raw: list[Any], expected: int) -> tuple[Point, ...]:
    if len(raw) != expected:
        raise ValueError("Incomplete landmark set")
    return tuple(Point(p.x, p.y, p.z, p.visibility, p.presence) for p in raw)


def _hands(result: Any) -> tuple[Hand, ...]:
    hands: list[Hand] = []
    if len(result.hand_landmarks) > 2:
        raise ValueError("Too many hand detections")
    for i, raw in enumerate(result.hand_landmarks):
        categories = result.handedness[i] if i < len(result.handedness) else []
        category = categories[0] if categories else None
        side = (category.category_name or "").lower() if category else ""
        hands.append(
            Hand(
                _points(raw, 21),
                side if side in ("left", "right") else None,
                category.score if category else None,
            )
        )
    return tuple(hands)


class MediaPipeTask:
    """One synchronous VIDEO task per stream. Only load verified bytes into MediaPipe."""

    def __init__(self, kind: Kind, model: bytes) -> None:
        if kind not in ("hands", "pose"):
            raise ValueError("Unsupported task")
        name = "hand_landmarker" if kind == "hands" else "pose_landmarker"
        lock = json.loads(TASK_LOCK.read_bytes())
        (pin,) = [row for row in lock["tasks"] if row["task_kind"] == name]
        self._digest = hashlib.sha256(model).hexdigest()
        if pin["sha256"] != "sha256:" + self._digest or pin["size_bytes"] != len(model):
            raise ValueError("Unverified task bytes")
        self.kind = kind
        self._model = model
        self._version: str = lock["python_package"]["version"]
        self._options = (
            {
                "num_hands": 2,
                "min_hand_detection_confidence": 0.5,
                "min_hand_presence_confidence": 0.5,
            }
            if kind == "hands"
            else {
                "num_poses": 1,
                "min_pose_detection_confidence": 0.5,
                "min_pose_presence_confidence": 0.5,
                "output_segmentation_masks": False,
            }
        )
        self._options["min_tracking_confidence"] = 0.5
        self._previous: FrameStamp | None = None
        self._origin_us = 0
        self._last_ms = -1
        self._native: Any = None

    def identity(self) -> dict[str, object]:
        return {
            "schema": "signlab-mediapipe-video/1",
            "kind": self.kind,
            "task_sha256": self._digest,
            "runtime": {
                "mediapipe": self._version,
                "platform": [platform.system(), platform.machine()],
            },
            "settings": {
                **self._options,
                "delegate": "CPU",
                "running_mode": "VIDEO",
                "timestamp": "source-pts-relative-floor-ms-strict-increase",
                "max_gap_us": MAX_GAP_US,
                "handedness": "reported-unmodified" if self.kind == "hands" else None,
            },
        }

    def _create(self, mp: Any) -> Any:
        if mp.__version__ != self._version:
            raise RuntimeError("Unsupported landmarker runtime")
        vision = mp.tasks.vision
        options = {
            **self._options,
            "base_options": mp.tasks.BaseOptions(
                model_asset_buffer=self._model, delegate=mp.tasks.BaseOptions.Delegate.CPU
            ),
            "running_mode": vision.RunningMode.VIDEO,
        }
        if self.kind == "hands":
            return vision.HandLandmarker.create_from_options(
                vision.HandLandmarkerOptions(**options)
            )
        return vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(**options))

    def detect(self, stamp: FrameStamp, rgb: RGB) -> Detections:
        mp = import_module("mediapipe")
        if stamp.reset_after(self._previous):
            self.close()
        if self._native is None:
            self._native = self._create(mp)
            self._origin_us = stamp.time_us
        # Preserve the exact signed source time in the stream. Only MediaPipe needs integer ms.
        task_ms = max(self._last_ms + 1, (stamp.time_us - self._origin_us) // 1000)
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        result = self._native.detect_for_video(image, task_ms)
        self._previous = stamp
        self._last_ms = task_ms
        if self.kind == "hands":
            return _hands(result)
        if len(result.pose_landmarks) > 1:
            raise ValueError("Too many poses")
        return _points(result.pose_landmarks[0], 33) if result.pose_landmarks else ()

    def close(self) -> None:
        native, self._native = self._native, None
        self._previous = None
        self._last_ms = -1
        if native is not None:
            native.close()
