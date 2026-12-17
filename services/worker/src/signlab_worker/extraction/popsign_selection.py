"""Freeze a reviewed PopSign subset by reference. Never move or relabel a recording."""

import csv
import io
import json
from collections import Counter
from collections.abc import Iterator
from hashlib import sha256
from pathlib import Path
from typing import NamedTuple

from signlab_storage import LocalStore, StorageError
from signlab_storage.files import checked, private_path, write_record
from signlab_storage.records import check_id

from . import popsign
from .pipeline import publish_index, read_index
from .popsign_clip import reopen
from .popsign_report import Report
from .streams import Kind, Stream
from .views import _lengths

FORMAT = "signlab-popsign-selection/1"
_ALL = "popsign-qc-all.csv"
_FLAGS = "popsign-qc-flagged.csv"


class _Row(NamedTuple):
    sign: str
    split: str
    status: str
    reason: str
    longest_track: str
    recording_id: str
    clip_version: str


def _rows(directory: Path, name: str, checksum: object) -> list[_Row]:
    raw = checked(directory / name).read_bytes()
    if sha256(raw).hexdigest() != checksum:
        raise StorageError("changed")
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    if next(reader, None) != list(_Row._fields):
        raise ValueError("Unexpected PopSign review header")
    result = []
    for values in reader:
        if len(values) != len(_Row._fields) or not all(values):
            raise ValueError("Incomplete PopSign review")
        result.append(_Row(*values))
    return result


def _review(
    root: Path, collection: str, expected: int
) -> tuple[dict[str, _Row], dict[str, object]]:
    directory = checked(root / "qc")
    raw = checked(directory / "popsign-qc-run.json").read_bytes()
    run = json.loads(raw)
    if (
        not isinstance(run, dict)
        or run.get("version") != "1"
        or run.get("collection") != collection
    ):
        raise ValueError("Review belongs to a different collection or format")
    checksums = run.get("checksums")
    if not isinstance(checksums, dict):
        raise StorageError("invalid_metadata")
    rows = _rows(directory, _ALL, checksums.get(_ALL))
    flags = _rows(directory, _FLAGS, checksums.get(_FLAGS))
    counts: dict[str, Counter[str]] = {}
    by_record = {}
    for row in rows:
        check_id(row.recording_id)
        check_id(row.clip_version)
        if (
            row.recording_id in by_record
            or row.status not in ("pass", "tracking", "gesture")
            or (row.status == "pass") != (row.reason == "pass")
        ):
            raise ValueError("Conflicting PopSign review")
        counts.setdefault(row.sign, Counter())[row.status] += 1
        by_record[row.recording_id] = row
    if (
        expected < 1
        or len(rows) - len(flags) != expected
        or flags != [row for row in rows if row.status != "pass"]
        or counts != run.get("counts")
    ):
        raise ValueError("Review totals or held-out records do not match")
    return by_record, {
        "run_sha256": sha256(raw).hexdigest(),
        "all_sha256": checksums[_ALL],
        "flagged_sha256": checksums[_FLAGS],
        "counts": {label: dict(group) for label, group in counts.items()},
    }


def _archives(
    store: LocalStore, root: Path, version: str
) -> Iterator[tuple[popsign.Job, dict[str, object], dict[str, str]]]:
    data = read_index(store, version, "signlab-popsign-collection/1")
    refs = data.get("archives")
    jobs = [popsign.Job(s, label) for s, labels in popsign.COUNTS.items() for label in labels]
    if (
        data.get("attribution") != popsign.CREDIT
        or not isinstance(refs, dict)
        or refs.keys() != {job.key for job in jobs}
    ):
        raise StorageError("invalid_metadata")
    settings = None
    for job in jobs:
        receipt = checked(root / (job.key + ".receipt")).read_text("ascii")
        if refs[job.key] != receipt:
            raise StorageError("changed")
        index, clips = popsign.archive_index(store, job, receipt)
        current = (index.get("tasks"), index.get("decoder"))
        if settings is not None and settings != current:
            raise StorageError("incompatible_stream")
        settings = current
        yield job, index, clips


def select(root: Path, expected_passed: int) -> tuple[str, dict[str, object]]:
    """Check every clip and both streams, then atomically publish only passing references."""
    root = private_path(checked(root.absolute()))
    store = LocalStore(checked(root / "store"))
    collection = checked(root / "collection.receipt").read_text("ascii")
    check_id(collection)
    rows, review = _review(root, collection, expected_passed)
    inventory = popsign.Inventory({}, set(), set())
    report = Report()
    selected: dict[str, dict[str, str]] = {split: {} for split in popsign.COUNTS}
    for job, archive, clips in _archives(store, root, collection):
        for record, ref in clips.items():
            row = rows.pop(record, None)
            if row is None or (row.sign, row.split, row.clip_version) != (
                job.label,
                job.split,
                ref,
            ):
                raise ValueError("Review does not match the archive")
            sizes: dict[Kind, int] = {}
            source, streams = reopen(store, ref, archive=archive, sizes=sizes)
            inventory.add(source)
            longest = max(_lengths(streams["hands"]).values(), default=0)
            if (
                source["label"] != job.sign
                or source["split"] != job.split
                or source["recording_id"] != record
                or source["archive_sha256"] != archive["archive_sha256"]
                or row.longest_track != str(longest)
                or (row.status == "pass" and longest < 10)
            ):
                raise StorageError("invalid_source")
            if row.status == "pass":
                selected[job.split][record] = ref
                report.add(source, streams, sizes)
    if rows or sum(map(len, selected.values())) != expected_passed:
        raise ValueError("Incomplete PopSign selection")
    summary = report.summary()
    version = publish_index(
        store,
        {
            "format": FORMAT,
            "collection": collection,
            "attribution": popsign.CREDIT,
            "purpose": "extraction-only",
            "review": review,
            "splits": selected,
            "report": summary,
        },
    )
    write_record(root / "selected.receipt", version.encode("ascii"))
    return version, summary


def open_selected(
    store: LocalStore, version: str, *, split: str
) -> Iterator[tuple[dict[str, object], dict[Kind, Stream]]]:
    """Require an explicit provider split. No decoding, model, or review files required."""
    if split not in popsign.COUNTS:
        raise ValueError("Unknown PopSign split")
    data = read_index(store, version, FORMAT)
    groups = data.get("splits")
    if (
        data.get("purpose") != "extraction-only"
        or data.get("attribution") != popsign.CREDIT
        or not isinstance(groups, dict)
        or groups.keys() != popsign.COUNTS.keys()
        or not isinstance(groups[split], dict)
    ):
        raise StorageError("invalid_metadata")
    for record, ref in groups[split].items():
        source, streams = reopen(store, ref)
        if source["recording_id"] != record or source["split"] != split:
            raise StorageError("invalid_source")
        yield source, streams
