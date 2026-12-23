"""Generated evaluation is a closed permission set, even for paired Studio clients."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from signlab_contracts.evaluation import (
    Metrics,
    Selection,
    measures,
    members,
    pin,
    policy,
    separate,
)
from signlab_contracts.intake import Development, Offer, SourceRef

from signlab_api.app import create_app


def test_evaluation_boundaries(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_JOBS_TOKEN", "test")
    with TestClient(create_app(), base_url="http://localhost") as client:
        route = f"/monitor/experiments/{uuid4()}/evaluate"
        assert client.get(route).status_code == 403
        for action in ("score-input", "scored"):
            assert client.post(f"/queue/{uuid4()}/{action}", json={}).status_code == 401
        client.headers.update(
            {
                "Sec-Fetch-Site": "same-origin",
                "X-Studio-Origin": "http://localhost",
                "Origin": "http://localhost",
            }
        )
        assert client.get(route).status_code == 401
        assert client.post(route, json={}).status_code == 401


def test_protocol_freezes_purpose_groups_and_label_order() -> None:
    a = policy("generated-a")
    b = policy("generated-b")
    assert a.protocol != b.protocol and a.dataset != b.dataset
    assert len({r[2] for k in (a.cohort, b.cohort) for r in members(k)}) == 40
    saved = Selection.model_validate(
        {
            **a.model_dump(),
            "model_id": str(uuid4()),
            "checkpoint": pin("checkpoint"),
            "purpose": "independent-generated",
        }
    )
    for field, value in (
        ("protocol", b.protocol),
        ("dataset", b.dataset),
        ("purpose", "validation"),
        ("labels", list(reversed(a.labels))),
        ("cohort", "train"),
        ("plan", pin("v1")),
        ("path", "any"),
    ):
        with pytest.raises(ValidationError):
            Selection.model_validate({**saved.model_dump(), field: value})


@pytest.mark.parametrize("index", [0, 9])
@pytest.mark.parametrize(
    ("field", "column"), [("signer", 0), ("session", 1), ("id", 2), ("sha256", 2)]
)
def test_reject_any_development_overlap(index: int, field: str, column: int) -> None:
    development = Development(
        permission=pin("development"),
        coordinates="unmirrored-image-xyz",
        partitions=["train" if i < 5 else "validation" for i in range(10)],
    )
    clips = [
        SourceRef(
            id=pin(i),
            sha256=pin(i),
            size=10,
            label="hello",
            signer=pin(["s", i]),
            session=pin(["session", i]),
            frames=32,
        )
        for i in range(10)
    ]
    source = Offer(
        format="studio-source/1",
        dataset="generated",
        route="raw",
        origin="synthetic",
        permission=pin("permit"),
        use="extraction",
        duplicates=0,
        excluded=0,
        missing_files=0,
        unmatched=0,
        clips=clips,
        development=development,
    )
    separate("generated-a", source)
    with pytest.raises(ValueError):
        separate("generated-a", source.model_copy(update={"origin": "participant"}))
    clips[index] = clips[index].model_copy(update={field: members("generated-a")[1][column]})
    with pytest.raises(ValueError, match="overlap"):
        separate("generated-a", source.model_copy(update={"clips": clips}))


def test_no_partial_or_invented_metrics() -> None:
    confusion = [[4, 0, 0, 0, 0] for _ in range(5)]
    rows, macro, accuracy = measures(confusion)
    assert rows[0].precision == 0.2 and rows[0].recall == 1 and rows[0].f1 == pytest.approx(1 / 3)
    assert rows[1].precision == rows[1].recall == rows[1].f1 == 0
    assert macro.f1 == pytest.approx(1 / 15) and accuracy == 0.2
    ok = Metrics(
        confusion=confusion,
        macro=macro,
        per_class=rows,
        accuracy=accuracy,
        median_ms=3.0,
        p95_ms=5.0,
        failed=0,
        excluded=0,
        missing=0,
    )
    for field, value in (
        ("failed", 1),
        ("accuracy", 1.0),
        ("p95_ms", 2.0),
        ("median_ms", float("nan")),
        ("confusion", confusion[:-1] + [[0, 0, 0, 0, 3]]),
    ):
        with pytest.raises(ValidationError):
            Metrics.model_validate({**ok.model_dump(), field: value})
