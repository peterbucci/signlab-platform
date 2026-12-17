"""The collection only becomes available after a verified sample and a complete pass."""

import json
import os
import sys
from collections.abc import Iterator
from importlib.util import find_spec
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from signlab_storage import LocalStore, Source, StorageError

from signlab_worker.extraction.__main__ import main
from signlab_worker.extraction.audit import EXPECTED, Audit, Clip, Inventory, audit
from signlab_worker.extraction.batch import open_collection, run_batch
from signlab_worker.extraction.pipeline import Task
from signlab_worker.extraction.runtime import RGB, TASK_LOCK
from signlab_worker.extraction.streams import FrameStamp, Hand, Kind, Point

SPEC: dict[str, object] = {"decoder": "test/1"}


def inventory(path: Path) -> tuple[LocalStore, Audit]:
    store = LocalStore(path / "store")
    source = path / "private"
    source.mkdir()
    store.approve("root", source)
    clips = []
    for i, label in enumerate((*EXPECTED, "yes")):
        name = f"test-{i}.mp4"
        (source / name).write_bytes(bytes([i]))
        (row,) = store.register(
            "root",
            [
                Source(
                    name,
                    "recording",
                    origin="synthetic",
                    permission_id="granted",
                    permitted_uses=("extraction",),
                )
            ],
        )
        clips.append(
            Clip(
                recording_id=row.artifact.id,
                label=label,
                authorized=True,
                signer_id="private-signer",
                session_id="private-session",
                permission_id="granted",
            )
        )
    spec = Inventory(
        format="signlab-extraction-inventory/1",
        purpose="synthetic",
        review_id="checked",
        clips=tuple(clips),
    )
    return store, audit(store, spec)


def frames(data: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    for i in range(12):
        yield FrameStamp(i, i * 33000), np.full((2, 2, 3), data[0], dtype=np.uint8)


class Hands:
    def __init__(self, fail: bool) -> None:
        self.fail = fail

    def identity(self) -> dict[str, object]:
        return {
            "kind": "hands",
            "runtime": "test",
            "schema": "demo/1",
            "task_sha256": "b" * 64,
            "settings": {},
        }

    def detect(self, stamp: FrameStamp, rgb: RGB) -> tuple[Hand, ...]:
        if self.fail and rgb[0, 0, 0] == 5:
            raise RuntimeError("Synthetic failure after sampling")
        return (Hand((Point(0.1, 0.1, 0.1),) * 21),)

    def close(self) -> None:
        pass


def tasks() -> dict[Kind, Task]:
    return {"hands": Hands(False)}


def test_sampling_then_resume_before_atomic_publication(tmp_path: Path) -> None:
    store, review = inventory(tmp_path)
    with pytest.raises(ValueError):
        run_batch(store, review, tasks, phase="extract", decoder=frames, decoder_spec=SPEC)
    sample = run_batch(store, review, tasks, phase="sample", decoder=frames, decoder_spec=SPEC)
    assert sample.version and sample.report["decoded_frames"] == 60
    assert len(list(open_collection(store, review, sample.version))) == 5
    with pytest.raises(ValueError):
        run_batch(
            store,
            review,
            tasks,
            phase="extract",
            sample_version=sample.version,
            decoder=frames,
            decoder_spec={"decoder": "test/2"},
        )
    revised = audit(store, review.inventory.model_copy(update={"review_id": "updated"}))
    with pytest.raises(ValueError):
        run_batch(
            store,
            revised,
            tasks,
            phase="extract",
            sample_version=sample.version,
            decoder=frames,
            decoder_spec=SPEC,
        )
    failed = run_batch(
        store,
        review,
        lambda: {"hands": Hands(True)},
        phase="extract",
        sample_version=sample.version,
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert failed.version is None and failed.report["status"] == "incomplete"
    full = run_batch(
        store,
        review,
        tasks,
        phase="extract",
        sample_version=sample.version,
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert full.version and full.report["detector_calls"] == {"hands": 12, "pose": 0}
    assert "private-signer" not in json.dumps(full.report)
    assert len(list(open_collection(store, review, full.version))) == 6
    again = run_batch(
        store,
        review,
        tasks,
        phase="extract",
        sample_version=sample.version,
        decoder=frames,
        decoder_spec=SPEC,
    )
    assert again.version == full.version and again.report["decoded_frames"] == 0
    (tmp_path / "store" / sample.version / "data").write_bytes(b"broken")
    with pytest.raises(StorageError, match="changed"):
        run_batch(
            store,
            review,
            tasks,
            phase="extract",
            sample_version=sample.version,
            decoder=frames,
            decoder_spec=SPEC,
        )


def test_missing_sign_cannot_authorize_collection(tmp_path: Path) -> None:
    store, review = inventory(tmp_path)
    partial = audit(
        store, review.inventory.model_copy(update={"clips": review.inventory.clips[1:]})
    )
    sample = run_batch(store, partial, tasks, phase="sample", decoder=frames, decoder_spec=SPEC)
    assert sample.version
    assert not sample.report["ready_for_full_pass"]
    assert "missing-signs" in str(sample.report["warnings"])
    with pytest.raises(ValueError, match="every sign"):
        run_batch(
            store,
            partial,
            tasks,
            phase="extract",
            sample_version=sample.version,
            decoder=frames,
            decoder_spec=SPEC,
        )


def test_native_generated_cli(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assets = TASK_LOCK.parents[3] / "artifacts/mediapipe"
    if not (
        find_spec("av") and find_spec("mediapipe") and (assets / "hand_landmarker.task").is_file()
    ):
        if os.environ.get("SIGNLAB_REQUIRE_NATIVE") == "1":
            pytest.fail("Missing native extraction input")
        pytest.skip("Requires PyAV and the verified hand task")
    streams = "both" if (assets / "pose_landmarker_lite.task").is_file() else "hands"
    base = tmp_path / "new"
    monkeypatch.setattr(sys, "argv", ["extraction", "example", "--output", str(base)])
    assert main() == 0
    capsys.readouterr()

    def invoke(action: str, *args: str) -> dict[str, Any]:
        monkeypatch.setattr(
            sys,
            "argv",
            [
                "extraction",
                action,
                "--inventory",
                str(base / "inventory.json"),
                "--store",
                str(base / "store"),
                *args,
            ],
        )
        assert main() == 0
        out = capsys.readouterr().out
        assert str(tmp_path) not in out and ".mp4" not in out and "recording_id" not in out
        data: dict[str, Any] = json.loads(out)
        return data

    assert invoke("audit")["total"]["decodable"] is None
    sample = invoke("sample", "--streams", streams)
    assert sample["report"]["detector_calls"] == {
        "hands": 60,
        "pose": 60 if streams == "both" else 0,
    }
    assert sample["report"]["total"]["decodable"] == 5
    assert sample["report"]["total"]["primary_at_least_10"] == 0
    full = invoke("extract", "--streams", streams, "--sample-version", sample["version"])
    assert full["report"]["total"]["cached"] == 5
    assert full["report"]["decoded_frames"] == 0
    assert full["report"]["detector_calls"] == {"hands": 0, "pose": 0}
