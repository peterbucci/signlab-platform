"""Process official PopSign game TARs offline. No video files are extracted to disk."""

from __future__ import annotations

import hashlib
import shutil
from collections import Counter, deque
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from signlab_storage import LocalStore, StorageError
from signlab_storage.files import checked, fingerprint, private_path, write_record
from signlab_storage.records import check_id

from .batch import Factory
from .pipeline import Decoder, publish_index, read_index, task_specs
from .popsign_archive import iter_clips
from .popsign_clip import reopen, track
from .views import coverage

# Tables 1 and 2, PopSign ASL v1.0 supplement. Never include the non-game variants.
COUNTS = {
    "train": {"hello": 569, "no": 591, "please": 588, "thankyou": 573, "yes": 568},
    "val": {"hello": 157, "no": 157, "please": 159, "thankyou": 152, "yes": 144},
    "test": {"hello": 134, "no": 133, "please": 136, "thankyou": 139, "yes": 139},
}
# Current game archives whose verified member counts differ from the paper.
# Accept these totals only for the exact release bytes inspected.
OBSERVED: dict[str, tuple[int, str]] = {
    "train-hello": (552, "9fc4346cc7bd8c65540f6e03d9621dba0de149989bef809d060ce6c49b1ade8f"),
    "train-no": (571, "291d1286aa773534d4f153cc02f168966b59f4301bd3e88bf87584e3ab713c45"),
    "train-please": (569, "eb5d73c440c3c1944e289d6a9ccbae81d70c92338d50eff246bb56d39683900d"),
    "train-thankyou": (557, "db1337840cd9ebb0b13a0593a2a3002f398ff2d98b9c55774e9c9bd455db68b2"),
    "train-yes": (549, "6abb131d188840a1974a7d086a1c045e09cf468ba181af787d70d9c7098abf6d"),
    "test-hello": (151, "d386aa511fa4f34a5274a7cbcbd5b4d3817f16850100c35f3096e9997cc0bb70"),
    "test-no": (153, "0577dfefed845fef1da77aff5f699c11b4b90fceeab3e307eae9d0e19304544b"),
    "test-please": (155, "16e060d6da5aed81d034fa4b7621e81332bb8db8b46e4695e7d6fbdf04313417"),
    "test-thankyou": (155, "6f9a2c6dbc30c10e15519ecc2cbefa2be467999e8f215e0951bef03ddfd748d4"),
    "test-yes": (158, "97e691951435de60e0370c7044239cae4d8e424b32b50a639743c0ec88bfed79"),
}
BASE = "https://signdata.cc.gatech.edu/data/popsign_v1_0/game/"
CREDIT = (
    "PopSign ASL v1.0, Georgia Institute of Technology and Deaf Professional Arts Network. "
    "CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . "
    "Derived hand and pose landmarks. Original game labels and splits retained."
)
FORMAT = "signlab-popsign-archive/1"
FREE_RESERVE = 4 * 1024**3


@dataclass(frozen=True)
class Job:
    split: str
    label: str

    def __post_init__(self) -> None:
        if self.split not in COUNTS or self.label not in COUNTS[self.split]:
            raise ValueError("Unknown PopSign split or sign")

    @property
    def count(self) -> int:
        if self.key in OBSERVED:
            return OBSERVED[self.key][0]
        return COUNTS[self.split][self.label]

    def matches(self, count: int, sha: object) -> bool:
        if self.key in OBSERVED:
            return (count, sha) == OBSERVED[self.key]
        return count == self.count

    @property
    def key(self) -> str:
        return f"{self.split}-{self.label}"

    @property
    def url(self) -> str:
        return f"{BASE}{self.split}/{self.label}.tar"

    @property
    def sign(self) -> str:
        return "thank you" if self.label == "thankyou" else self.label


def _members(path: Path, job: Job, sha: str) -> Iterator[tuple[dict[str, object], bytes]]:
    for signer, key, raw in iter_clips(path, job.label):
        source: dict[str, object] = {
            "recording_id": key,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "archive_sha256": sha,
            "size_bytes": len(raw),
            "signer_id": signer,
            "session_id": None,
            "label": job.sign,
            "split": job.split,
            "permission_id": "popsign-cc-by-4",
            "purpose": "extraction-only",
            "origin": "licensed",
        }
        yield source, raw


@dataclass
class Inventory:
    """Cross-archive guard for previously verified provider splits."""

    signers: dict[str, str]
    recordings: set[str]
    hashes: set[str]

    def add(self, source: dict[str, object]) -> None:
        signer, split = str(source["signer_id"]), str(source["split"])
        record, sha = str(source["recording_id"]), str(source["sha256"])
        if self.signers.setdefault(signer, split) != split:
            raise ValueError("Signer present in different PopSign splits")
        if record in self.recordings or sha in self.hashes:
            raise ValueError("Repeated PopSign recording or content")
        self.recordings.add(record)
        self.hashes.add(sha)


def archive_index(
    store: LocalStore, job: Job, version: str
) -> tuple[dict[str, object], dict[str, str]]:
    index = read_index(store, version, FORMAT)
    refs = index.get("clips")
    if (
        index.get("url") != job.url
        or index.get("attribution") != CREDIT
        or not isinstance(refs, dict)
        or not all(isinstance(k, str) and isinstance(v, str) for k, v in refs.items())
        or not job.matches(len(refs), index.get("archive_sha256"))
    ):
        raise StorageError("invalid_metadata")
    return index, refs


def verified_sources(
    store: LocalStore, job: Job, version: str, *, deep: bool = True
) -> Iterator[dict[str, object]]:
    index, refs = archive_index(store, job, version)
    for record, ref in refs.items():
        if deep:
            source, _ = reopen(store, ref, archive=index)
        else:
            meta = read_index(store, ref, "signlab-popsign-clip/1")
            raw_source = meta["source"]
            if not isinstance(raw_source, dict):
                raise StorageError("invalid_source")
            source = raw_source
        if (
            source["recording_id"] != record
            or source["label"] != job.sign
            or source["split"] != job.split
            or source["archive_sha256"] != index["archive_sha256"]
        ):
            raise StorageError("invalid_source")
        yield source


def process_archive(
    root: Path,
    job: Job,
    factory: Factory,
    *,
    decoder: Decoder,
    decoder_spec: dict[str, object],
    workers: int = 1,
    progress: Callable[[int, dict[str, int]], None] | None = None,
) -> str:
    """Commit one complete archive, verifying both streams again before returning receipt."""
    if not 1 <= workers <= 8:
        raise ValueError("Expected 1 to 8 workers")
    root = private_path(checked(root.absolute()))
    path = checked(root / "incoming" / (job.key + ".tar"))
    directory = checked(root / "store")
    directory.mkdir(mode=0o700, exist_ok=True)
    store = LocalStore(directory)
    receipt = checked(root / (job.key + ".receipt"))
    if receipt.exists():
        version = receipt.read_text(encoding="ascii")
        check_id(version)
        index = read_index(store, version, FORMAT)
        if index.get("decoder") != decoder_spec or index.get("tasks") != task_specs(factory()):
            raise ValueError("Stored PopSign extraction settings differ")
        for _ in verified_sources(store, job, version):
            pass
        return version

    inventory = Inventory({}, set(), set())
    for split, labels in COUNTS.items():
        for label in labels:
            prior = Job(split, label)
            file = checked(root / (prior.key + ".receipt"))
            if file.is_file():
                for item in verified_sources(store, prior, file.read_text("ascii"), deep=False):
                    inventory.add(item)
    sha, size = fingerprint(path)
    members = []
    for source, _ in _members(path, job, sha):
        inventory.add(source)
        members.append(source)
    if not job.matches(len(members), sha):
        raise ValueError("Unexpected number of videos or archive fingerprint")

    specs = task_specs(factory())

    def run(source: dict[str, object], raw: bytes) -> tuple[str, str, dict[str, int]]:
        tasks = factory()
        if task_specs(tasks) != specs:
            raise ValueError("Landmark task changed")
        key = track(store, source, raw, tasks, decoder=decoder, decoder_spec=decoder_spec)
        saved, streams = reopen(store, key)
        if source != saved:
            raise StorageError("invalid_source")
        counts = coverage(streams["hands"], streams["pose"])
        counts["primary_at_least_10"] = int(counts["primary"] >= 10)
        return str(source["recording_id"]), key, counts

    pending: deque[Future[tuple[str, str, dict[str, int]]]] = deque()
    refs: dict[str, str] = {}
    totals: Counter[str] = Counter()

    def drain() -> None:
        record, ref, counts = pending.popleft().result()
        refs[record] = ref
        for key, n in counts.items():
            if key == "max_gap_us":
                totals[key] = max(n, totals[key])
            elif key == "min_gap_us":
                if n:
                    totals[key] = min(n, totals.get(key, n))
            else:
                totals[key] += n
        if progress:
            progress(len(refs), dict(totals))

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for expected, (source, raw) in zip(members, _members(path, job, sha), strict=True):
            if expected != source:
                raise StorageError("changed")
            if shutil.disk_usage(root).free < FREE_RESERVE:
                raise OSError("Disk reserve reached")
            pending.append(pool.submit(run, source, raw))
            if len(pending) >= workers or not refs:
                drain()
        while pending:
            drain()

    if fingerprint(path) != (sha, size) or len(refs) != job.count:
        raise StorageError("changed")
    version = publish_index(
        store,
        {
            "format": FORMAT,
            "attribution": CREDIT,
            "url": job.url,
            "archive_sha256": sha,
            "archive_bytes": size,
            "clips": refs,
            "coverage": dict(totals),
            "tasks": specs,
            "decoder": decoder_spec,
        },
    )
    for _ in verified_sources(store, job, version):
        pass
    write_record(receipt, version.encode("ascii"))
    return version
