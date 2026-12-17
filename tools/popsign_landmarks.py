"""Run the five PopSign ASL v1.0 signs one archive at a time on a private machine."""

from __future__ import annotations

import argparse
import csv
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile

from signlab_storage import LocalStore, StorageError
from signlab_storage.files import checked, fingerprint, private_path, write_record
from signlab_storage.records import encode
from signlab_worker.extraction.__main__ import _models
from signlab_worker.extraction.pipeline import Task, publish_index, read_index
from signlab_worker.extraction.popsign import (
    COUNTS,
    CREDIT,
    FORMAT,
    FREE_RESERVE,
    Inventory,
    Job,
    process_archive,
    verified_sources,
)
from signlab_worker.extraction.popsign_selection import select
from signlab_worker.extraction.runtime import (
    TASK_LOCK,
    MediaPipeTask,
    decode,
    decoder_identity,
)
from signlab_worker.extraction.streams import Kind

JOBS = tuple(Job(split, label) for split in ("val", "train", "test") for label in COUNTS[split])
LIMIT = 6 * 1024**3


@contextmanager
def exclusive(root: Path) -> Iterator[None]:
    # The OS releases the lock even if an interrupted native job exits without cleanup.
    with checked(root / "runner.lock").open("a+b") as handle:
        if sys.platform == "win32":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


class OfficialOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        if newurl.rstrip("/") != req.full_url.rstrip("/"):
            raise ValueError("Unexpected download redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(job: Job, dest: Path) -> None:
    """Publish only closed, full-length responses. Never overwrite an existing archive."""
    if dest.exists():
        raise FileExistsError("Existing archive")
    if shutil.disk_usage(dest.parent).free < FREE_RESERVE:
        raise OSError("Disk reserve reached")
    opener = urllib.request.build_opener(OfficialOnly())
    with opener.open(job.url, timeout=90) as response:
        size = int(response.headers.get("Content-Length", "0"))
        if (
            response.status != 200
            or response.geturl().rstrip("/") != job.url
            or not 1024 <= size <= LIMIT
            or size % 512
        ):
            raise ValueError("Invalid PopSign response")
        if shutil.disk_usage(dest.parent).free < size + FREE_RESERVE:
            raise OSError("Insufficient space for archive")
        print(f"Downloading {job.key} ({size / 1e6:.0f} MB)", flush=True)
        checksum = sha256()
        count = 0
        with NamedTemporaryFile(
            dir=dest.parent, prefix=job.key + "-", suffix=".part", delete_on_close=False
        ) as tmp:
            while block := response.read(1024**2):
                count += len(block)
                if count > size or shutil.disk_usage(dest.parent).free < FREE_RESERVE + len(block):
                    raise OSError("Response too large or disk reserve reached")
                tmp.write(block)
                checksum.update(block)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            if count != size or fingerprint(Path(tmp.name)) != (
                checksum.hexdigest(),
                size,
            ):
                raise OSError("Incomplete download")
            if sys.platform == "win32":
                os.rename(tmp.name, dest)  # Windows refuses existing destinations.
            else:
                os.link(tmp.name, dest)
            write_record(dest.with_suffix(".managed"), encode([checksum.hexdigest(), size]))


def remove_verified(dest: Path, store: LocalStore, version: str) -> None:
    """Only release the exact temporary download owned by this runner."""
    marker = checked(dest.with_suffix(".managed"))
    if not marker.is_file() or not dest.exists():
        return
    index = read_index(store, version, FORMAT)
    claim = encode([index["archive_sha256"], index["archive_bytes"]])
    if (
        marker.read_bytes() != claim
        or checked(dest).stat().st_nlink != 1
        or encode(fingerprint(dest)) != claim
    ):
        raise StorageError("changed")
    dest.unlink()
    marker.unlink()


def run(root: Path, models: Path, workers: int, allow_download: bool, one: str | None) -> None:
    settings = decoder_identity()
    model_bytes = _models(models, "both")

    def factory() -> dict[Kind, Task]:
        return {kind: MediaPipeTask(kind, data) for kind, data in model_bytes.items()}

    factory()
    incoming = checked(root / "incoming")
    incoming.mkdir(mode=0o700, exist_ok=True)
    private = checked(root / "store")
    private.mkdir(mode=0o700, exist_ok=True)
    store = LocalStore(private)
    print(CREDIT, flush=True)
    for job in JOBS:
        if one and one != job.key:
            continue
        receipt = checked(root / (job.key + ".receipt"))
        dest = checked(incoming / (job.key + ".tar"))
        if not receipt.exists() and not dest.exists():
            if not allow_download:
                print(f"Waiting for {job.key}.tar", flush=True)
                return
            if any(incoming.glob("*.tar")):
                raise ValueError("Pending archive requires attention")
            for attempt in range(3):
                try:
                    download(job, dest)
                    break
                except (
                    urllib.error.URLError,
                    HTTPException,
                    TimeoutError,
                    ConnectionError,
                ):
                    if attempt == 2:
                        raise
                    time.sleep(3 * (attempt + 1))
        started = time.monotonic()
        print(f"Checking {job.key} ({job.count} clips)", flush=True)

        def progress(
            n: int, counts: dict[str, int], *, job: Job = job, started: float = started
        ) -> None:
            if n == 1 or n % 5 == 0 or n == job.count:
                state = {
                    "job": job.key,
                    "count": n,
                    "expected": job.count,
                    "seconds": round(time.monotonic() - started, 1),
                    "frames": counts["frames"],
                    "pose": counts["pose"],
                    "usable": counts["primary_at_least_10"],
                }
                write_record(root / "progress.json", encode(state), replace=True)
                print(f"{job.key}  {n}/{job.count}  {counts['frames']} frames", flush=True)

        version = process_archive(
            root,
            job,
            factory,
            decoder=decode,
            decoder_spec=settings,
            workers=workers,
            progress=progress,
        )
        remove_verified(dest, store, version)
        print(f"Verified {job.key}  {job.count} clips", flush=True)
    if not all((root / (j.key + ".receipt")).exists() for j in JOBS):
        return
    inventory = Inventory({}, set(), set())
    refs = {}
    for job in JOBS:
        key = checked(root / (job.key + ".receipt")).read_text("ascii")
        for source in verified_sources(store, job, key, deep=False):
            inventory.add(source)
        refs[job.key] = key
    if len(inventory.hashes) != sum(j.count for j in JOBS):
        raise ValueError("Incomplete collection")
    full = publish_index(
        store,
        {
            "format": "signlab-popsign-collection/1",
            "archives": refs,
            "attribution": CREDIT,
        },
    )
    write_record(root / "collection.receipt", full.encode("ascii"))
    print(
        f"Completed {len(inventory.recordings)} clips across {len(refs)} archives.",
        flush=True,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--models", type=Path, default=TASK_LOCK.parents[3] / "artifacts/mediapipe")
    parser.add_argument("--workers", type=int, choices=range(1, 9), default=4)
    parser.add_argument(
        "--download",
        action="store_true",
        help="Fetch official archives and delete only verified temporary downloads",
    )
    parser.add_argument("--only", choices=[j.key for j in JOBS])
    parser.add_argument(
        "--select-passed",
        type=int,
        metavar="COUNT",
        help="Verify the private QC review and freeze exactly COUNT passes from cache",
    )
    args = parser.parse_args()
    if args.select_passed is not None and (args.download or args.only):
        parser.error("Selection requires a complete local collection and no downloads")
    try:
        root = private_path(checked(args.root.absolute()))
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        with exclusive(root):
            if args.select_passed is not None:
                start = time.perf_counter()
                _, summary = select(root, args.select_passed)
                print(json.dumps({"seconds": time.perf_counter() - start, "report": summary}))
            else:
                run(root, args.models, args.workers, args.download, args.only)
        return 0
    except KeyboardInterrupt:
        print("Stopped. Run again to resume.", file=sys.stderr)
        return 130
    except (urllib.error.URLError, HTTPException, TimeoutError, ConnectionError):
        print(
            "Georgia Tech download failed. Check connectivity and retry.",
            file=sys.stderr,
        )
    except (
        OSError,
        ValueError,
        StorageError,
        RuntimeError,
        ImportError,
        EOFError,
        csv.Error,
    ) as error:
        if args.select_passed is not None:
            print(
                f"Selection failed ({type(error).__name__}). Check QC inputs and cache.",
                file=sys.stderr,
            )
            return 1
        print(
            f"Paused ({type(error).__name__}). Check space, lock, input and models. Verified streams remain reusable.",
            file=sys.stderr,
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
