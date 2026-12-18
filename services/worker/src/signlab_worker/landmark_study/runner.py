"""One private, exclusive checkpoint per plan and seed. Refuse any incomplete grid."""

import hashlib
import json
import multiprocessing
import time
from pathlib import Path
from typing import Any

from signlab_storage.files import checked, write_record

from signlab_worker.comparison.protocol import TIMEOUT, read, write
from signlab_worker.training.records import digest

from .features import prepare
from .fit import EPOCHS, fit_cell
from .metrics import SEEDS, summarize
from .protocol import Cohort, load, verify

Record = dict[str, Any]


def attempt(study: Path, name: str, seed: int, pin: str, plan: Record, c: Cohort) -> None:
    """The in-memory split is checked against the receipt by the parent before spawning."""
    try:
        folder = study / f"{name}-{seed}"
        x = load(study, name, plan["features"][name])
        train = c.matched & c.train
        validation = c.matched & ~c.train
        score = c.eligible[name] & ~c.train
        available = c.eligible[name]
        dense, _ = prepare(x[available], train[available])
        checksum = hashlib.sha256(dense.tobytes()).hexdigest()
        if checksum != plan["plans"][name]["sha256"]:
            raise ValueError("Changed model inputs")
        result = fit_cell(
            (dense[train[available]], c.labels[train]),
            (dense[validation[available]], c.labels[validation]),
            seed=seed,
            checkpoint=folder / "best.keras",
            scoring=(dense[score[available]], c.labels[score]),
        )
        result.update(protocol_sha256=pin, name=name, input_sha256=checksum)
        write(folder / "run.json", result)
    except Exception:  # noqa: BLE001 - avoid propagating exceptions containing private paths.
        raise SystemExit(1) from None


def completed(study: Path, name: str, seed: int, pin: str, plan: Record) -> Record:
    folder = checked(study / f"{name}-{seed}")
    receipt = read(checked(folder / "receipt.json"))
    path = checked(folder / "run.json")
    if receipt["status"] != "finished" or receipt["run_sha256"] != digest(path):
        raise ValueError("Incomplete or changed fit")
    result = read(path)
    checkpoint = checked(folder / "best.keras")
    frozen = plan["plans"][name]
    history = result["history"]
    if (
        result["protocol_sha256"] != pin
        or result["name"] != name
        or result["seed"] != seed
        or result["input_sha256"] != frozen["sha256"]
        or result["width"] != frozen["width"]
        or result["sha256"] != digest(checkpoint)
        or result["size_bytes"] != checkpoint.stat().st_size
        or not result["weights_changed"]
        or not 1 <= len(history) <= EPOCHS
        or [row["epoch"] for row in history] != list(range(1, len(history) + 1))
    ):
        raise ValueError("Incompatible attempt")
    best = max(history, key=lambda row: row["val_accuracy"])
    if (best["epoch"], best["val_accuracy"]) != (result["epoch"], result["val_accuracy"]):
        raise ValueError("Changed checkpoint choice")
    return result


def run(study: Path, manifest: Path, pin: str) -> None:
    plan, c = verify(study, manifest, pin)
    for name in c.plans:
        for seed in SEEDS:
            folder = study / f"{name}-{seed}"
            if not folder.exists():
                folder.mkdir(mode=0o700)
                print(f"Starting {name}, seed {seed}", flush=True)
                child = multiprocessing.get_context("spawn").Process(
                    target=attempt, args=(study, name, seed, pin, plan, c)
                )
                start = time.monotonic()
                child.start()
                try:
                    child.join(max(0, TIMEOUT - (time.monotonic() - start)))
                    status = (
                        "timeout"
                        if child.is_alive()
                        else ("finished" if child.exitcode == 0 else "failed")
                    )
                finally:
                    if child.is_alive():
                        child.terminate()
                        child.join()
                write(
                    folder / "receipt.json",
                    {
                        "status": status,
                        "wall_seconds": time.monotonic() - start,
                        "run_sha256": digest(folder / "run.json") if status == "finished" else None,
                    },
                )
            completed(study, name, seed, pin, plan)
            print(f"Verified {name}, seed {seed}", flush=True)


def report(study: Path, manifest: Path, pin: str) -> None:
    plan, c = verify(study, manifest, pin)
    grid = {
        name: {seed: completed(study, name, seed, pin, plan) for seed in SEEDS} for name in c.plans
    }
    if len({cell["sha256"] for runs in grid.values() for cell in runs.values()}) != len(grid) * len(
        SEEDS
    ):
        raise ValueError("Reused checkpoint")
    result = summarize(
        c.labels[~c.train].tolist(),
        grid,
        {name: mask[~c.train].tolist() for name, mask in c.eligible.items()},
        c.matched[~c.train].tolist(),
    )
    result.update(
        format="signlab-landmark-validation/1",
        protocol_sha256=pin,
        scope="development-only",
        support=plan["support"],
        association=plan["association"],
        matched_train=plan["matched_train"],
    )
    data = json.dumps(result, sort_keys=True, indent=2, allow_nan=False) + "\n"
    write_record(study / "validation.json", data.encode())
