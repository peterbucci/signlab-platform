"""Exercise QC selection with generated archives, real receipts and no external data."""

import csv
import io
import json
import shutil
import tarfile
from collections import Counter, defaultdict
from collections.abc import Iterator
from hashlib import sha256
from pathlib import Path

import numpy as np
import pytest
from signlab_storage import LocalStore, StorageError

from signlab_worker.extraction import popsign
from signlab_worker.extraction.pipeline import Task, publish_index, read_index
from signlab_worker.extraction.popsign_clip import reopen
from signlab_worker.extraction.popsign_selection import FORMAT, open_selected, select
from signlab_worker.extraction.runtime import RGB
from signlab_worker.extraction.streams import Detections, FrameStamp, Hand, Kind, Point

Row = dict[str, str]
_FIELDS = ("sign", "split", "status", "reason", "longest_track", "recording_id", "clip_version")
_ALL = "popsign-qc-all.csv"
_FLAGGED = "popsign-qc-flagged.csv"
_RUN = "popsign-qc-run.json"


class _Detector:
    def __init__(self, kind: Kind) -> None:
        self.kind = kind

    def identity(self) -> dict[str, object]:
        return {
            "kind": self.kind,
            "schema": "synthetic/1",
            "task_sha256": "c" * 64,
            "runtime": "fake",
            "settings": {},
        }

    def detect(self, stamp: FrameStamp, rgb: RGB) -> Detections:
        point = Point(0.2, 0.5, 0.0)
        return (Hand((point,) * 21, "left"),) if self.kind == "hands" else (point,) * 33

    def close(self) -> None:
        pass


def _tasks() -> dict[Kind, Task]:
    return {"hands": _Detector("hands"), "pose": _Detector("pose")}


def _decode(raw: bytes) -> Iterator[tuple[FrameStamp, RGB]]:
    for i in range(int(raw.split(b":")[0])):
        yield FrameStamp(i, i * 33_000), np.zeros((2, 2, 3), dtype=np.uint8)


def _archive(root: Path, job: popsign.Job, lengths: tuple[int, ...]) -> str:
    path = root / "incoming" / f"{job.key}.tar"
    with tarfile.open(path, "w:") as archive:
        for i, length in enumerate(lengths):
            member = tarfile.TarInfo(f"study.{job.split}-{job.label}-{i}.mp4")
            data = f"{length}:{member.name}".encode()
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    version = popsign.process_archive(
        root, job, _tasks, decoder=_decode, decoder_spec={"schema": "synthetic/1"}
    )
    path.unlink()
    return version


@pytest.fixture(scope="module")
def collection(tmp_path_factory: pytest.TempPathFactory) -> Iterator[tuple[Path, list[Row]]]:
    root = tmp_path_factory.mktemp("selection")
    (root / "incoming").mkdir()
    (root / "qc").mkdir()
    # A 12-frame gesture flag remains excluded even though tracking was good.
    samples = {"train": ("thankyou", (10, 12, 9)), "val": ("hello", (10,)), "test": ("yes", (10,))}
    with pytest.MonkeyPatch.context() as patch:
        for split, (label, lengths) in samples.items():
            patch.setitem(popsign.COUNTS, split, {label: len(lengths)})
        patch.setattr(popsign, "OBSERVED", {})
        patch.setattr(popsign, "FREE_RESERVE", 0)
        rows = []
        archives = {}
        for split, (label, lengths) in samples.items():
            job = popsign.Job(split, label)
            version = archives[job.key] = _archive(root, job, lengths)
            store = LocalStore(root / "store")
            clips = read_index(store, version, popsign.FORMAT)["clips"]
            assert isinstance(clips, dict)
            for record, clip in clips.items():
                _, streams = reopen(store, clip)
                length = len(streams["hands"].frames)
                status = {10: "pass", 12: "gesture", 9: "tracking"}[length]
                rows.append(
                    {
                        "sign": label,
                        "split": split,
                        "status": status,
                        "reason": "pass" if status == "pass" else "review",
                        "longest_track": str(length),
                        "recording_id": record,
                        "clip_version": clip,
                    }
                )
        digest = publish_index(
            store,
            {
                "format": "signlab-popsign-collection/1",
                "archives": archives,
                "attribution": popsign.CREDIT,
            },
        )
        (root / "collection.receipt").write_text(digest, encoding="ascii")
        yield root, rows


@pytest.fixture
def sample(collection: tuple[Path, list[Row]], tmp_path: Path) -> tuple[Path, list[Row]]:
    root, rows = collection
    return shutil.copytree(root, tmp_path / "sample"), [row.copy() for row in rows]


def _qc(root: Path, rows: list[Row], flagged: list[Row] | None = None) -> None:
    """Recompute digests and counts so metadata tests reach the actual consistency checks."""
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for row in rows:
        counts[row["sign"]][row["status"]] += 1
    if flagged is None:
        flagged = [row for row in rows if row["status"] != "pass"]
    checksums = {}
    for name, entries in ((_ALL, rows), (_FLAGGED, flagged)):
        path = root / "qc" / name
        with path.open("w", encoding="utf-8", newline="") as file:
            writer = csv.DictWriter(file, fieldnames=_FIELDS)
            writer.writeheader()
            writer.writerows(entries)
        checksums[name] = sha256(path.read_bytes()).hexdigest()
    run = {
        "version": "1",
        "collection": (root / "collection.receipt").read_text("ascii"),
        "checksums": checksums,
        "counts": counts,
    }
    (root / "qc" / _RUN).write_text(json.dumps(run), encoding="utf-8")


def _reject(root: Path, expected: int = 3) -> None:
    with pytest.raises((ValueError, StorageError)):
        select(root, expected_passed=expected)
    assert not (root / "selected.receipt").exists()


def test_reopen_only_passes_in_the_requested_split(sample: tuple[Path, list[Row]]) -> None:
    root, rows = sample
    _qc(root, rows)
    _reject(root, expected=4)
    version, summary = select(root, expected_passed=3)
    assert (root / "selected.receipt").read_text("ascii") == version
    assert select(root, expected_passed=3) == (version, summary)
    total = summary["total"]
    assert isinstance(total, dict)
    assert total["clips"] == total["primary_at_least_10"] == 3
    assert total["clips_by_split"] == {"train": 1, "val": 1, "test": 1}
    assert all(row["recording_id"] not in json.dumps(summary) for row in rows)
    store = LocalStore(root / "store")
    for row in rows:
        if row["status"] == "pass":
            (opened,) = open_selected(store, version, split=row["split"])
            assert opened == reopen(store, row["clip_version"])
    with pytest.raises((ValueError, StorageError)):
        list(open_selected(store, version, split="all"))


def test_reader_rejects_relinked_splits(sample: tuple[Path, list[Row]]) -> None:
    root, rows = sample
    _qc(root, rows)
    version, _ = select(root, expected_passed=3)
    store = LocalStore(root / "store")
    data = read_index(store, version, FORMAT)
    splits = data["splits"]
    assert isinstance(splits, dict)
    splits["val"], splits["test"] = splits["test"], splits["val"]
    changed = publish_index(store, data)
    with pytest.raises(StorageError):
        list(open_selected(store, changed, split="val"))


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("longest_track", "11"),
        ("recording_id", "a" * 64),
        ("clip_version", "b" * 64),
        ("split", "test"),
        ("sign", "yes"),
        ("status", "unchecked"),
        ("reason", ""),
    ],
)
def test_even_excluded_rows_must_match(
    sample: tuple[Path, list[Row]], key: str, value: str
) -> None:
    root, rows = sample
    next(row for row in rows if row["status"] == "gesture")[key] = value
    _qc(root, rows)
    _reject(root)


def test_pass_cannot_override_short_track(sample: tuple[Path, list[Row]]) -> None:
    root, rows = sample
    short = next(row for row in rows if row["status"] == "tracking")
    short.update(status="pass", reason="pass")
    _qc(root, rows)
    _reject(root, expected=4)


def test_flagged_must_be_exact_complement(sample: tuple[Path, list[Row]]) -> None:
    root, rows = sample
    a, b = [row for row in rows if row["status"] != "pass"]
    for flagged in ([a], [a, a], [a, {**b, "reason": "changed"}], rows):
        _qc(root, rows, flagged)
        _reject(root)
    for inconsistent in ([row for row in rows if row != a], [*rows, a]):
        _qc(root, inconsistent)
        _reject(root)


def test_qc_evidence_bound_to_receipts_and_both_csvs(sample: tuple[Path, list[Row]]) -> None:
    root, rows = sample
    _qc(root, rows)
    path = root / "qc" / _RUN
    run = json.loads(path.read_bytes())
    changes: dict[str, object] = {"version": "2", "collection": "0" * 64, "counts": {}}
    for key, value in changes.items():
        path.write_text(json.dumps({**run, key: value}), encoding="utf-8")
        _reject(root)
    for name in (_ALL, _FLAGGED):
        _qc(root, rows)
        with (root / "qc" / name).open("ab") as file:
            file.write(b"\n")
        _reject(root)
    _qc(root, rows)
    (root / "train-thankyou.receipt").write_text("0" * 64, encoding="ascii")
    _reject(root)


@pytest.mark.parametrize("key", ["decoder", "tasks"])
def test_archive_settings_must_match_retained_streams(
    sample: tuple[Path, list[Row]], key: str
) -> None:
    root, rows = sample
    store = LocalStore(root / "store")
    receipt = root / "collection.receipt"
    data = read_index(store, receipt.read_text("ascii"), "signlab-popsign-collection/1")
    archives = data["archives"]
    assert isinstance(archives, dict)
    for name, ref in archives.items():
        archive = read_index(store, ref, popsign.FORMAT)
        archive[key] = {"schema": "different/1"}
        archives[name] = publish_index(store, archive)
        (root / f"{name}.receipt").write_text(archives[name], encoding="ascii")
    receipt.write_text(publish_index(store, data), encoding="ascii")
    _qc(root, rows)
    _reject(root)


@pytest.mark.parametrize("status", ["pass", "tracking"])
def test_damaged_landmarks_block_selection(sample: tuple[Path, list[Row]], status: str) -> None:
    root, rows = sample
    _qc(root, rows)
    clip = next(row["clip_version"] for row in rows if row["status"] == status)
    streams = read_index(LocalStore(root / "store"), clip, "signlab-popsign-clip/1")["streams"]
    assert isinstance(streams, dict)
    (root / "store" / streams["pose"] / "data").write_bytes(b"damaged")
    _reject(root)
