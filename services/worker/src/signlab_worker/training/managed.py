"""Bounded #27 queue consumer. Each lease runs the validated #65 fit loop in a fresh process."""

from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import time
from collections.abc import Callable
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING
from urllib.error import HTTPError
from zipfile import ZipFile

from pydantic import RootModel
from signlab_contracts.evaluation import ScoreClaim
from signlab_contracts.intake import Offer
from signlab_contracts.jobs import Completion, Failure, Ticket
from signlab_contracts.training import (
    MAX_CHECKPOINT,
    MAX_MANIFEST,
    Epoch,
    FitClaim,
    FitInput,
    Runtime,
    Trained,
    Update,
)
from signlab_storage import LocalStore, StorageError
from signlab_storage.records import digest, encode

from signlab_worker.runner import persist, post

if TYPE_CHECKING:
    from .inputs import Prepared
    from .registry import Experiment


def load_batch(store: LocalStore, job: FitClaim, task: FitInput) -> tuple[Experiment, Prepared]:
    """Consume only committed metadata and the processed tensor. Never decode a source clip."""
    import numpy as np

    from signlab_worker.features.batch import _code_digest
    from signlab_worker.prepare import adapter_digest

    from .inputs import LABELS, Manifest, Prepared
    from .registry import validate_examples
    from .studio import validate_settings

    config = task.configuration
    b = config.binding
    req = job.request
    offer = Offer.model_validate(store.read_link(task.source))
    permission = offer.development
    if (
        not permission
        or permission.permission != b.permission
        or digest(config.model_dump()) != req.configuration_sha256
        or b.processed_id != req.processed_id
        or config.training.epochs != req.total
        or b.code != _code_digest(offer.route == "video")
        or b.adapter != adapter_digest()
    ):
        raise ValueError("Stale or unauthorized configuration")
    order = store.read_link(b.order)
    receipt = store.read_link(b.split)
    plans = validate_settings(
        encode(config.model_dump()), order=encode(order), receipt=encode(receipt)
    )
    (plan,) = (p for p in plans if p.seed == req.seed)
    arm = Manifest.model_validate_json(encode(order["manifest"]))
    if arm.dataset_id != task.source:
        raise ValueError("Changed inventory")
    members = receipt["members"]
    if not isinstance(members, list) or len(members) != len(offer.clips):
        raise ValueError("Incomplete split")
    rows = iter(arm.samples)
    groups: dict[tuple[str, str], str] = {}
    for i, clip in enumerate(offer.clips):
        part = permission.partitions[i]
        member = members[i]
        if (
            member["partition"] != part
            or member["origin"] != offer.origin
            or member["recording"] != digest(["recording", clip.id])
        ):
            raise ValueError("Reassigned recording")
        for kind, value in (
            ("signer", clip.signer),
            ("session", clip.session),
            ("recording", clip.id),
        ):
            if not value or groups.setdefault((kind, value), part) != part:
                raise ValueError("Group overlap")
        if member["exclusion"] is None:
            s = next(rows)
            if (
                s.partition,
                s.recording_id,
                s.signer_id,
                s.session_id,
                s.label,
                digest(["clip", s.artifact_id]),
            ) != (part, clip.id, clip.signer, clip.session, clip.label, member["clip"]):
                raise ValueError("Changed eligible order")
    if next(rows, None) is not None:
        raise ValueError("Unexpected sample")
    entry = store.manifest(b.dataset_version)
    if (
        not entry
        or entry.output.id != "processed-" + b.dataset_version
        or entry.output.sha256 != b.output_sha256
        or entry.output.size_bytes != len(arm.samples) * 30 * 126 * 4
    ):
        raise ValueError("Wrong processed artifact")
    spec = entry.inputs
    if (
        spec["format"] != "signlab-feature-batch/1"
        or spec["code_sha256"] != b.code
        or spec["plan_sha256"] != arm.plan
        or spec["split_sha256"] != b.split
        or spec["statistics_sha256"] is not None
    ):
        raise ValueError("Wrong batch contract")
    raw = store.read(entry.output.id)
    if hashlib.sha256(raw).hexdigest() != b.output_sha256:
        raise ValueError("Corrupt input")
    values = np.frombuffer(raw, dtype="<f4").reshape(len(arm.samples), 30, 126)
    labels = np.asarray([LABELS.index(s.label) for s in arm.samples], dtype=np.int64)
    mask = np.asarray([s.partition == "train" for s in arm.samples], dtype=np.bool_)
    data = Prepared(arm.dataset_id, (values[mask], labels[mask]), (values[~mask], labels[~mask]))
    validate_examples(data)
    return plan, data


def runtime() -> Runtime:
    # Include each graph implementation and the exact loop used in this worker.
    root = Path(__file__).parent
    names = (
        "managed",
        "studio",
        "fit",
        "registry",
        "records",
        "inputs",
        "splits",
        "graphs",
        "encoders",
        "selective",
    )
    return Runtime(
        python=sys.version.split()[0],
        keras=version("keras"),
        tensorflow=version("tensorflow"),
        numpy=version("numpy"),
        threads=1,
        deterministic=True,
        code=digest(
            {n: hashlib.sha256((root / (n + ".py")).read_bytes()).hexdigest() for n in names}
        ),
    )


def execute(
    job: FitClaim,
    task: FitInput,
    root: Path,
    report: Callable[[Epoch], None],
    check: Callable[[], None],
) -> Trained:
    plan, data = load_batch(LocalStore(root / "managed"), job, task)
    check()
    from .fit import fit

    epochs: list[Epoch] = []

    def record(values: dict[str, float], best: int) -> None:
        row = Epoch.model_validate({**values, "best": best})
        report(row)
        epochs.append(row)

    with TemporaryDirectory(prefix="signlab-fit-") as directory:
        path = Path(directory) / "best.keras"
        result = fit(plan, data, path, check, record)
        check()
        if result["weights_changed"] is not True or path.stat().st_size > MAX_CHECKPOINT:
            raise ValueError("Invalid checkpoint")
        pin = persist(root, path.read_bytes(), limit=MAX_CHECKPOINT)
        with ZipFile(path) as archive:
            weights = hashlib.sha256(archive.read("model.weights.h5")).hexdigest()
        if pin != result["sha256"]:
            raise ValueError("Changed checkpoint")
    b = task.configuration.binding
    graph = result["graph"]
    if not isinstance(graph, dict):
        raise TypeError("Missing graph")
    return Trained.model_validate(
        {
            "format": "studio-checkpoint/1",
            "job_id": job.job_id,
            "attempt_id": job.attempt_id,
            "request": job.request,
            "source": task.source,
            "build": task.build,
            "split": b.split,
            "order": b.order,
            "output_sha256": b.output_sha256,
            "checkpoint": pin,
            "weights": weights,
            "size": result["size_bytes"],
            "graph": graph["graph_sha256"],
            "parameters": result["parameters"],
            "initial": result["initial_weights_sha256"],
            "weights_changed": True,
            "reload_error": result["reload_max_absolute_error"],
            "training_ms": result["training_ms"],
            "runtime": runtime(),
            "epochs": epochs,
        }
    )


def perform(job: FitClaim) -> None:
    route = f"/queue/{job.job_id}/"
    ticket = Ticket(token=job.token).model_dump_json().encode()
    task = FitInput.model_validate_json(post(route + "fit-input", ticket, limit=65536))
    root = Path(os.environ["SIGNLAB_RESULTS"])

    def report(row: Epoch) -> None:
        post(route + "epoch", Update(token=job.token, metrics=row).model_dump_json().encode())

    # The supervisor renews the lease and kills the child on cancellation, even inside a batch.
    def check() -> None:
        if not root.is_dir():
            raise OSError("Results volume unavailable")

    result = execute(job, task, root, report, check)
    pin = persist(root, encode(result.model_dump()), limit=MAX_MANIFEST)
    post(route + "trained", Completion(token=job.token, sha256=pin).model_dump_json().encode())


def pulse() -> None:
    if heartbeat := os.environ.get("SIGNLAB_HEARTBEAT"):
        Path(heartbeat).touch()


class Assignment(RootModel[FitClaim | ScoreClaim]):
    pass


def consume_once() -> None:
    raw = post("/queue/claim-fit")
    if not raw:
        return
    job = Assignment.model_validate_json(raw).root
    route = f"/queue/{job.job_id}/"
    ticket = Ticket(token=job.token).model_dump_json().encode()
    end = time.monotonic() + 1800
    with subprocess.Popen(
        [sys.executable, "-m", "signlab_worker.training.managed", "--attempt"],
        stdin=subprocess.PIPE,
    ) as child:
        try:
            assert child.stdin
            child.stdin.write(raw)
            child.stdin.close()
            while child.poll() is None:
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= end:
                        break
                    post(route + "heartbeat", ticket)
                    pulse()
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
        if child.returncode:
            reason = Failure(
                token=job.token, reason="handler_error" if child.returncode == 2 else "transient"
            )
            post(route + "fail", reason.model_dump_json().encode())


def main() -> None:
    if sys.argv[1:] == ["--attempt"]:
        try:
            job = Assignment.model_validate_json(sys.stdin.buffer.read(4097)).root
            if isinstance(job, ScoreClaim):
                from .evaluate import perform_score

                perform_score(job)
            else:
                perform(job)
        except HTTPError as error:
            sys.exit(2 if error.code in (409, 422) else 1)
        except (
            ValueError,
            KeyError,
            StorageError,
            StopIteration,
            TypeError,
            IndexError,
            FloatingPointError,
        ):
            sys.exit(2)
        except Exception:  # noqa: BLE001 - private process boundary, never emit input diagnostics
            # The parent records a bounded transient retry without exposing paths or inputs.
            sys.exit(1)
        return
    while True:
        try:
            consume_once()
        except (OSError, ValueError):
            print("training_exchange_failed", file=sys.stderr, flush=True)
        else:
            pulse()
        time.sleep(1)


if __name__ == "__main__":
    main()
