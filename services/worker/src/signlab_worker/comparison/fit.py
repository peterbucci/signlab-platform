"""Verify #24 once per invocation. Run each cell in a fresh bounded CPU process."""

import hashlib
import multiprocessing
import time
from collections.abc import Callable
from pathlib import Path

from signlab_contracts.presets import presets
from signlab_storage import LocalStore

from signlab_worker.features.batch import prepare_desktop
from signlab_worker.training.inputs import LABELS, Manifest, Prepared
from signlab_worker.training.records import digest
from signlab_worker.training.registry import Experiment, validate_examples
from signlab_worker.training.runner import _configure_cpu, _run

from .protocol import TIMEOUT, matrix, read, verify, write
from .resources import peak_bytes


def check_examples(data: Prepared, manifest: Manifest, expected: str) -> None:
    """Reconstruct the cache byte order after transport to each child."""
    validate_examples(data)
    if data.dataset_id != manifest.dataset_id:
        raise ValueError("Unexpected dataset")
    rows = {
        "train": iter(zip(*data.train, strict=True)),
        "validation": iter(zip(*data.validation, strict=True)),
    }
    checksum = hashlib.sha256()
    for sample in manifest.samples:
        row = next(rows[sample.partition], None)
        if row is None or LABELS[row[1]] != sample.label:
            raise ValueError("Changed row membership or label")
        checksum.update(row[0].astype("<f4", copy=False).tobytes())
    if (
        any(next(group, None) is not None for group in rows.values())
        or checksum.hexdigest() != expected
    ):
        raise ValueError("Changed input matrix")


def attempt(
    folder: Path,
    pin: str,
    job: Experiment,
    data: Prepared,
    manifest: Manifest,
    membership: str,
    features: str,
) -> None:
    def load(check: Callable[[], None], record: dict[str, object]) -> Prepared:
        check_examples(data, manifest, features)
        record.update(
            receipt_sha256=job.receipt_sha256,
            split_order_sha256=membership,
            feature_plan_sha256=presets()["A"].sha256,
            dataset_version=job.dataset_version,
            feature_bytes_sha256=features,
        )
        return data

    try:
        _configure_cpu(job.threads)
        try:
            _run(job, folder, lambda: False, load)
        except FileExistsError:
            raise
        except Exception:  # noqa: BLE001 - retain costs for failed or unavailable models.
            failed = True
        else:
            failed = False
        path = folder / "run.json"
        if path.is_file():
            write(
                folder / "cost.json",
                {
                    "cpu_seconds": time.process_time(),
                    "peak_bytes": peak_bytes(),
                    "protocol_sha256": pin,
                    "run_sha256": digest(path),
                },
            )
        if failed:
            raise SystemExit(1)
    except Exception:  # noqa: BLE001 - backend and filesystem errors can expose private paths.
        raise SystemExit(1) from None


def completed(folder: Path, pin: str) -> bool:
    if folder.is_symlink() or folder.is_junction():
        raise ValueError("Unexpected linked attempt")
    cost = read(folder / "cost.json")
    path = folder / "run.json"
    if cost["protocol_sha256"] != pin or cost["run_sha256"] != digest(path):
        raise ValueError("Changed attempt record")
    run = read(path)
    if run["status"] != "succeeded":
        return False
    if digest(folder / "best.keras") != run["checkpoint"]["sha256"]:
        raise ValueError("Changed checkpoint")
    return True


def run_all(study: Path, store: LocalStore, pin: str) -> None:
    source, plan = verify(study, store, pin)
    jobs = matrix(source, plan["version"])
    print("Verifying approved sources and cached features", flush=True)
    data = prepare_desktop(
        store, presets()["A"], source, version=plan["version"], desktop_version="v2"
    )
    check_examples(data, source.manifest, plan["feature_bytes_sha256"])
    failed = []
    for index, (key, job) in enumerate(jobs.items(), start=1):
        folder = study / key
        receipt = study / f"{key}.json"
        if folder.exists() and not receipt.exists():
            raise ValueError("An attempt is active or was interrupted")
        if not folder.exists() and not receipt.exists():
            # Claim this cell exclusively before spawning. Keep interrupted claims as evidence.
            write(study / f"{key}.started", {"protocol_sha256": pin})
            print(f"{index}/{len(jobs)} {key} starting", flush=True)
            child = multiprocessing.get_context("spawn").Process(
                target=attempt,
                args=(
                    folder,
                    pin,
                    job,
                    data,
                    source.manifest,
                    plan["membership_sha256"],
                    plan["feature_bytes_sha256"],
                ),
            )
            start = time.monotonic()
            child.start()
            try:
                child.join(max(0, TIMEOUT - (time.monotonic() - start)))
                status = (
                    "timeout"
                    if child.is_alive()
                    else "finished"
                    if child.exitcode == 0
                    else "failed"
                )
            finally:
                if child.is_alive():
                    child.terminate()
                    child.join()
            write(receipt, {"status": status, "wall_seconds": time.monotonic() - start})
        if (
            not receipt.exists()
            or read(receipt)["status"] != "finished"
            or not completed(folder, pin)
        ):
            failed.append(key)
            print(f"{key} incomplete", flush=True)
        else:
            print(f"{key} verified", flush=True)
    if failed:
        raise ValueError("Incomplete comparison, selection blocked")
