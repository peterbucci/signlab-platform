"""Real #23 receipts, reviewed development splits and the #102 cache."""

import hashlib
from pathlib import Path
from uuid import uuid4

import pytest
from signlab_contracts.intake import Intake, IntakeClaim, Published
from signlab_contracts.prepare import Input, PrepareClaim, Recipe, Report, Request
from signlab_contracts.presets import presets
from signlab_storage import LocalStore, StorageError
from signlab_storage.records import digest

from signlab_worker.extract_job import extract
from signlab_worker.intake import feature_fixture, inspect
from signlab_worker.prepare import execute
from signlab_worker.runner import persist


def setup_job(tmp_path: Path, *, leak: bool = False) -> tuple[PrepareClaim, Recipe]:
    store = LocalStore(tmp_path / "managed")
    root = tmp_path / "generated"
    review = feature_fixture(root)
    if leak:
        review.clips[15] = review.clips[15].model_copy(
            update={"signer": review.clips[0].signer, "session": "bad"}
        )
    offer = inspect(root, store, review, "examples")
    key = store.save_link(offer.model_dump())
    batch = IntakeClaim(
        job_id=str(uuid4()),
        token=str(uuid4()),
        attempt_id=str(uuid4()),
        request=Intake(
            format="studio-extract/1",
            stage="extraction",
            handler="raw",
            manifest_id=key,
            streams=["hands"],
            total=21,
        ),
    )
    raw = extract(batch, lambda i, n: None)
    assert isinstance(raw, bytes)
    doc = Published.model_validate_json(raw)
    recipe = Recipe(
        plan=presets()["A"],
        inputs=[
            Input(ordinal=u.ordinal, stream=u.stream, version=u.version, extraction_id=str(uuid4()))
            for u in doc.units
        ],
    )
    return PrepareClaim(
        job_id=str(uuid4()),
        attempt_id=str(uuid4()),
        token=str(uuid4()),
        request=Request(
            format="studio-prepare/1",
            stage="preprocessing",
            handler="preview",
            batch=batch.job_id,
            receipt=persist(tmp_path, raw, limit=131072),
            manifest_id=key,
            binding=digest(recipe.model_dump()["inputs"]),
            plan_sha256=recipe.plan.sha256,
            sample=0,
            total=21,
            preview=None,
            expected=None,
        ),
    ), recipe


class Interrupted(Exception):
    pass


def test_direct_build(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    job, recipe = setup_job(tmp_path)
    direct = job.model_copy(
        update={"request": job.request.model_copy(update={"handler": "build", "sample": None})}
    )
    progress: list[int] = []
    built = Report.model_validate_json(execute(direct, recipe, lambda i, n: progress.append(i)))
    assert built.preview is None and built.output and not built.output.cache_hit
    assert built.pins.eligible == list(range(20)) and progress[-1] == 21
    assert progress == sorted(progress)
    preview = Report.model_validate_json(execute(job, recipe, lambda *_: None))
    assert built.pins == preview.pins
    linked = job.model_copy(
        update={
            "request": job.request.model_copy(
                update={"handler": "build", "preview": job.job_id, "expected": "0" * 64}
            )
        }
    )
    with pytest.raises(ValueError, match="preview_changed"):
        execute(linked, recipe, lambda *_: None)
    with pytest.raises(ValueError, match="changed_recipe"):
        execute(direct, recipe.model_copy(update={"plan": presets()["v1"]}), lambda *_: None)


def test_features(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    job, recipe = setup_job(tmp_path)
    store = LocalStore(tmp_path / "managed")

    def step(done: int, total: int) -> None:
        assert 1 <= done <= total == 21

    saved = []
    for name in ("A", "v1"):
        plan = presets()[name]
        current = recipe.model_copy(update={"plan": plan})
        preview = job.model_copy(
            update={"request": job.request.model_copy(update={"plan_sha256": plan.sha256})}
        )
        doc = Report.model_validate_json(execute(preview, current, step))
        assert (
            doc.preview and len(doc.preview.stages) == 7 and doc.preview.estimated_bytes == 302400
        )
        assert (
            doc.pins.train == 15
            and doc.pins.validation == 5
            and doc.pins.eligible == list(range(20))
        )
        build = preview.model_copy(
            update={
                "request": preview.request.model_copy(
                    update={
                        "handler": "build",
                        "preview": preview.job_id,
                        "expected": digest(doc.pins.model_dump()),
                    }
                )
            }
        )

        def stop(i: int, n: int) -> None:
            if i == 3:
                raise Interrupted("cancel")

        with pytest.raises(Interrupted, match="cancel"):
            execute(build, current, stop)
        for hit in [False, True]:
            result = Report.model_validate_json(execute(build, current, step))
            assert result.output and result.output.cache_hit is hit and result.output.size == 302400
            assert (
                hashlib.sha256(store.read("processed-" + result.output.version)).hexdigest()
                == result.output.sha256
            )
            saved.append(result.output.version)
    assert saved[0] == saved[1] != saved[2] == saved[3]
    assert store.verify("processed-" + saved[0]).size_bytes == 302400
    with pytest.raises(ValueError):
        execute(job, recipe.model_copy(update={"plan": presets()["v1"]}), step)
    with pytest.raises(ValueError):
        execute(
            job.model_copy(update={"request": job.request.model_copy(update={"sample": 20})}),
            recipe,
            step,
        )
    with pytest.raises(ValueError):
        execute(
            job.model_copy(update={"request": job.request.model_copy(update={"handler": "build"})}),
            recipe,
            step,
        )


def test_separation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    job, recipe = setup_job(tmp_path, leak=True)
    with pytest.raises(ValueError, match="both partitions"):
        execute(job, recipe, lambda i, n: None)
    with pytest.raises(ValueError, match="both partitions"):
        request = job.request.model_copy(update={"handler": "build", "sample": None})
        execute(job.model_copy(update={"request": request}), recipe, lambda *_: None)
    review = feature_fixture(tmp_path / "generated")
    for edit in ({"training_permission": None}, {"coordinates": None}):
        with pytest.raises((StorageError, ValueError)):
            inspect(
                tmp_path / "generated",
                LocalStore(tmp_path / "managed"),
                review.model_copy(update=edit),
                "examples",
            )
