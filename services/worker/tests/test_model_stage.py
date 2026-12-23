from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from signlab_contracts.architectures import presets
from signlab_contracts.intake import Offer
from signlab_contracts.model_stage import Binding, Configuration, Policy, desktop_layout
from signlab_contracts.prepare import Report
from signlab_contracts.training import FitClaim, FitInput, FitRequest
from signlab_storage import LocalStore
from signlab_storage.records import digest, encode

if TYPE_CHECKING:
    from tests.test_prepare import setup_job
else:
    from test_prepare import setup_job

from signlab_worker.prepare import execute
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.managed import load_batch
from signlab_worker.training.registry import FAMILIES, Experiment, baseline
from signlab_worker.training.studio import validate_settings


def test_round_trip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    job, recipe = setup_job(tmp_path)
    preview = Report.model_validate_json(execute(job, recipe, lambda *_: None))
    build = job.model_copy(
        update={
            "request": job.request.model_copy(
                update={
                    "handler": "build",
                    "preview": job.job_id,
                    "expected": digest(preview.pins.model_dump()),
                }
            )
        }
    )
    doc = Report.model_validate_json(execute(build, recipe, lambda *_: None))
    store = LocalStore(tmp_path / "managed")
    assert doc.output
    proof = store.read_link(doc.pins.split)
    receipt = encode(proof)
    order = encode(store.read_link(doc.pins.order))
    assert baseline().model_dump(mode="json") == desktop_layout()
    source = doc.request.manifest_id
    permission = Offer.model_validate(store.read_link(source)).development
    assert permission
    binding = Binding(
        processed_id=str(uuid4()),
        dataset_version=doc.output.version,
        output_sha256=doc.output.sha256,
        split=doc.pins.split,
        order=doc.pins.order,
        eligible_sha256=str(proof["eligible_sha256"]),
        sources=doc.request.binding,
        code=doc.pins.code,
        adapter=doc.pins.adapter,
        permission=permission.permission,
        statistics=None,
        dtype="float32-le",
        label_order=list(LABELS),
        features=desktop_layout(),
    )
    policy = Policy(
        optimizer="adam",
        learning_rate=0.0003,
        batch_size=32,
        patience=8,
        monitor="val_accuracy",
        threads=1,
        epochs=30,
        seeds=[42, 43, 44],
    )
    assert set(presets()) == set(FAMILIES)
    for architecture in presets().values():
        config = Configuration(
            format="studio-model/1", architecture=architecture, training=policy, binding=binding
        )
        wire = encode(config.model_dump())
        plans = validate_settings(wire, order=order, receipt=receipt)
        assert [p.seed for p in plans] == policy.seeds
        for plan in plans:
            assert plan.architecture == architecture and plan.features == baseline()
            assert Experiment.model_validate_json(plan.model_dump_json()) == plan
        task = FitInput(configuration=config, source=source, build=job.job_id)
        claim = FitClaim(
            job_id=str(uuid4()),
            attempt_id=str(uuid4()),
            token=str(uuid4()),
            request=FitRequest(
                format="studio-train/1",
                handler="fit",
                stage="training",
                configuration_id=str(uuid4()),
                configuration_sha256=digest(config.model_dump()),
                processed_id=binding.processed_id,
                seed=42,
                total=30,
                run_id=str(uuid4()),
            ),
        )
        chosen, _ = load_batch(store, claim, task)
        assert chosen == plans[0]
    with pytest.raises(ValueError):
        load_batch(
            store,
            claim.model_copy(update={"request": claim.request.model_copy(update={"seed": 90})}),
            task,
        )
    with monkeypatch.context() as patch:
        patch.setattr(store, "read", lambda _: b"corrupt")
        with pytest.raises(ValueError, match="Corrupt input"):
            load_batch(store, claim, task)
    layout = desktop_layout()
    broken: list[dict[str, object]] = [
        {"plan_sha256": "0" * 64},
        {"requires_mask": True},
        {"channels": layout["channels"][::-1]},
        {"primary": "other"},
        {"max_age_us": 1},
        {"streams": ["pose"]},
    ]
    for bad in broken:
        with pytest.raises(ValueError):
            Binding.model_validate(binding.model_dump() | {"features": layout | bad})
    changes: list[dict[str, object]] = [
        {"label_order": list(reversed(LABELS))},
        {"statistics": "f" * 64},
        {"split": "0" * 64},
        {"eligible_sha256": "0" * 64},
        {"sources": "a" * 64},
        {"order": "a" * 64},
    ]
    for change in changes:
        with pytest.raises(ValueError):
            validate_settings(
                encode(config.model_dump() | {"binding": binding.model_dump() | change}),
                order=order,
                receipt=receipt,
            )
