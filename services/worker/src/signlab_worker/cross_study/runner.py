"""Train three plans per batch in separate, bounded CPU processes."""

import hashlib
import json
import multiprocessing
import time
from pathlib import Path

from signlab_storage.files import checked, write_record

from signlab_worker.comparison.protocol import TIMEOUT, read, write
from signlab_worker.comparison.resources import peak_bytes
from signlab_worker.landmark_study.features import prepare
from signlab_worker.landmark_study.metrics import SEEDS
from signlab_worker.landmark_study.protocol import Cohort, load
from signlab_worker.landmark_study.runner import completed as check_checkpoint
from signlab_worker.training.records import digest

from .fit import fit_cell
from .metrics import CELLS, PLANS, key, summarize
from .protocol import Record, verify


def attempt(
    folder: Path, cache: Path, name: str, seed: int, pin: str, frozen: Record, c: Cohort
) -> None:
    try:
        family, plan = CELLS[name]
        x = load(cache, plan, frozen["features"][plan])
        available = c.eligible[plan]
        train = c.train & c.matched
        validation = ~c.train & c.matched
        score = ~c.train & available
        dense, _ = prepare(x[available], train[available])
        checksum = hashlib.sha256(dense.tobytes()).hexdigest()
        if checksum != frozen["plans"][plan]["sha256"]:
            raise ValueError("Changed normalized inputs")
        result = fit_cell(
            (dense[train[available]], c.labels[train]),
            (dense[validation[available]], c.labels[validation]),
            family=family,
            seed=seed,
            checkpoint=folder / "best.keras",
            scoring=(dense[score[available]], c.labels[score]),
        )
        result.update(
            protocol_sha256=pin,
            name=name,
            family=family,
            plan=plan,
            input_sha256=checksum,
            cpu_seconds=time.process_time(),
            peak_bytes=peak_bytes(),
        )
        write(folder / "run.json", result)
    except Exception:  # noqa: BLE001 - backend errors can contain private paths
        raise SystemExit(1) from None


def completed(study: Path, name: str, seed: int, pin: str, frozen: Record) -> Record:
    family, plan = CELLS[name]
    inputs = frozen["plans"][plan]
    result = check_checkpoint(study, name, seed, pin, {"plans": {name: inputs}})
    if (
        result["family"] != family
        or result["plan"] != plan
        or result["parameters"] != frozen["cells"][name]["parameters"]
    ):
        raise ValueError("Incompatible architecture or landmark plan")
    receipt = read(checked(study / f"{name}-{seed}" / "receipt.json"))
    return {**result, "wall_seconds": receipt["wall_seconds"]}


def _batch(
    study: Path, cache: Path, family: str, seed: int, pin: str, frozen: Record, cohort: Cohort
) -> None:
    """Only resume between batches. A partial or failed batch remains visible."""
    names = [key(family, plan) for plan in PLANS]
    folders = {name: study / f"{name}-{seed}" for name in names}
    if any(folder.exists() for folder in folders.values()):
        for name in names:
            completed(study, name, seed, pin, frozen)
        return
    context = multiprocessing.get_context("spawn")
    running: dict[str, tuple[multiprocessing.process.BaseProcess, float]] = {}
    try:
        for name, folder in folders.items():
            folder.mkdir(mode=0o700)
            worker = context.Process(
                target=attempt, args=(folder, cache, name, seed, pin, frozen, cohort)
            )
            start = time.monotonic()
            worker.start()
            running[name] = (worker, start)
        while running:
            for name, (child, start) in list(running.items()):
                child.join(0.05)
                elapsed = time.monotonic() - start
                if child.is_alive():
                    if elapsed < TIMEOUT:
                        continue
                    child.terminate()
                    child.join()
                    status = "timeout"
                else:
                    status = "finished" if child.exitcode == 0 else "failed"
                folder = folders[name]
                write(
                    folder / "receipt.json",
                    {
                        "status": status,
                        "wall_seconds": elapsed,
                        "run_sha256": digest(folder / "run.json") if status == "finished" else None,
                    },
                )
                print(f"{name} seed {seed} {status} ({elapsed:.1f}s)", flush=True)
                del running[name]
    finally:
        for process, _ in running.values():
            if process.is_alive():
                process.terminate()
            process.join()
    for name in names:
        completed(study, name, seed, pin, frozen)


def run(study: Path, cache: Path, manifest: Path, pin: str) -> None:
    frozen, cohort = verify(study, cache, manifest, pin)
    for seed, family in frozen["batches"]:
        print(f"Checking {family} seed {seed}", flush=True)
        _batch(study, cache, family, seed, pin, frozen, cohort)


def report(study: Path, cache: Path, manifest: Path, pin: str) -> None:
    frozen, c = verify(study, cache, manifest, pin)
    grid = {
        name: {seed: completed(study, name, seed, pin, frozen) for seed in SEEDS} for name in CELLS
    }
    if len({run["sha256"] for runs in grid.values() for run in runs.values()}) != len(CELLS) * len(
        SEEDS
    ):
        raise ValueError("Reused checkpoint")
    result = summarize(
        c.labels[~c.train].tolist(),
        grid,
        {plan: c.eligible[plan][~c.train].tolist() for plan in PLANS},
        c.matched[~c.train].tolist(),
    )
    result.update(
        format="signlab-cross-validation/1",
        protocol_sha256=pin,
        scope="development-only",
        support={p: frozen["support"][p] for p in PLANS},
        matched_train=frozen["matched_train"],
    )
    data = json.dumps(result, sort_keys=True, indent=2, allow_nan=False) + "\n"
    write_record(study / "validation.json", data.encode())
