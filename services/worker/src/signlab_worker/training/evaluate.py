"""Read one frozen private checkpoint. No optimizer, training call or external test path."""

import hashlib
import os
from collections.abc import Callable
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory

import keras
import numpy as np
import tensorflow as tf
from signlab_contracts import evaluation
from signlab_contracts.evaluation import (
    Cohort,
    Metrics,
    Report,
    ScoreClaim,
    ScoreInput,
    landmarks,
    measures,
    members,
    separate,
)
from signlab_contracts.intake import Offer
from signlab_contracts.jobs import Completion, Progress, Ticket
from signlab_contracts.training import MAX_CHECKPOINT, MAX_MANIFEST, FitClaim
from signlab_storage import LocalStore
from signlab_storage.files import source_path
from signlab_storage.records import digest, encode

from signlab_worker.desktop_preprocessing import FloatArray, preprocess_desktop
from signlab_worker.features.desktop import verify_desktop
from signlab_worker.runner import persist, post

from . import selective as _selective  # noqa: F401 - register safe Keras layers
from .fit import score_clips
from .inputs import LABELS, Prepared, fingerprint
from .managed import load_batch, runtime
from .paired_metrics import classification
from .registry import summary


def holdout(key: Cohort, development: Prepared) -> tuple[FloatArray, list[int]]:
    verify_desktop("v2")
    seen = {fingerprint(row) for x, _ in (development.train, development.validation) for row in x}
    rows = []
    labels = []
    for i, (_, _, expected, label) in enumerate(members(key)):
        raw = landmarks(key, i)
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError("Changed recording")
        row = preprocess_desktop(np.frombuffer(raw, dtype="<f4").reshape(-1, 21, 3), version="v2")
        identity = fingerprint(row)
        if row.shape != (30, 126) or identity in seen:
            raise ValueError("Ineligible sample")
        seen.add(identity)
        rows.append(row)
        labels.append(LABELS.index(label))
    batch = np.stack(rows)
    if (
        hashlib.sha256(batch.astype("<f4", copy=False).tobytes()).hexdigest()
        != evaluation.TENSORS[key]
    ):
        raise ValueError("Changed evaluation features")
    return batch, labels


def execute(
    job: ScoreClaim, task: ScoreInput, root: Path, progress: Callable[[int], None]
) -> Report:
    req = job.request
    doc = task.trained
    if (
        digest(doc.model_dump()) != req.bundle
        or doc.checkpoint != req.checkpoint
        or doc.request.run_id != req.run
        or doc.request.configuration_sha256 != req.configuration
        or doc.split != req.split
        or req.split != task.fit.configuration.binding.split
        or doc.build != task.fit.build
        or doc.source != task.fit.source
    ):
        raise ValueError("Reassigned checkpoint")
    store = LocalStore(root / "managed")
    separate(req.cohort, Offer.model_validate(store.read_link(task.fit.source)))
    fit = FitClaim(
        job_id=doc.job_id, attempt_id=doc.attempt_id, token=job.token, request=doc.request
    )
    plan, data = load_batch(store, fit, task.fit)
    with source_path(root, req.checkpoint).open("rb") as stream:
        raw = stream.read(MAX_CHECKPOINT + 1)
    if len(raw) != doc.size or hashlib.sha256(raw).hexdigest() != req.checkpoint:
        raise ValueError("Checkpoint changed")
    tf.config.experimental.enable_op_determinism()
    keras.utils.set_random_seed(plan.seed)
    with TemporaryDirectory(prefix="signlab-score-") as tmp:
        path = Path(tmp) / "frozen.keras"
        path.write_bytes(raw)
        model = keras.saving.load_model(path, compile=False, safe_mode=True)
        if (
            summary(model, plan.architecture)["graph_sha256"] != doc.graph
            or model.count_params() != doc.parameters
        ):
            raise ValueError("Incompatible model")
    x, truth = holdout(req.cohort, data)
    tensor = hashlib.sha256(x.astype("<f4", copy=False).tobytes()).hexdigest()
    # score_clips checks before warm-up and then before each recording.
    finished = -1

    def check() -> None:
        nonlocal finished
        if finished > 0 and finished % 4 == 0:
            progress(finished)
        finished += 1

    guesses, times = score_clips(model, x, check)
    aggregate = classification(truth, guesses, times)
    matrix = aggregate["confusion"]
    rows, macro, accuracy = measures(matrix)
    metrics = Metrics(
        confusion=matrix,
        accuracy=accuracy,
        macro=macro,
        per_class=rows,
        median_ms=median(times),
        p95_ms=aggregate["inference_p95_ms"],
        missing=0,
        excluded=0,
        failed=0,
    )
    progress(len(guesses))
    here = Path(__file__)
    return Report(
        format="independent-report/1",
        request=req,
        job_id=job.job_id,
        attempt_id=job.attempt_id,
        tensor=tensor,
        runtime=runtime(),
        scorer=digest(
            [
                hashlib.sha256(p.read_bytes()).hexdigest()
                for p in (here, here.with_name("paired_metrics.py"), Path(evaluation.__file__))
            ]
        ),
        metrics=metrics,
    )


def perform_score(job: ScoreClaim) -> None:
    route = f"/queue/{job.job_id}/"
    ticket = Ticket(token=job.token).model_dump_json().encode()
    task = ScoreInput.model_validate_json(post(route + "score-input", ticket, limit=65536))
    root = Path(os.environ["SIGNLAB_RESULTS"])

    def progress(n: int) -> None:
        event = Progress(
            format="signlab-progress/1", token=job.token, completed=n, total=job.request.total
        )
        post(route + "progress", event.model_dump_json().encode())

    result = execute(job, task, root, progress)
    pin = persist(root, encode(result.model_dump()), limit=MAX_MANIFEST)
    post(route + "scored", Completion(token=job.token, sha256=pin).model_dump_json().encode())
