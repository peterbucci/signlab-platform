"""Only generated data in temporary roots. Never inspect the private research registry."""

from io import BytesIO
from pathlib import Path
from typing import Literal
from unittest.mock import patch
from uuid import uuid4

import numpy as np
import pytest
from signlab_contracts.intake import FailedClips, Intake, IntakeClaim, Offer, Published
from signlab_storage import Artifact, LocalStore, StorageError

from signlab_worker.extract_job import extract
from signlab_worker.intake import Review, fixtures, inspect, points


def claim(store: LocalStore, offer: Offer) -> IntakeClaim:
    return IntakeClaim(
        job_id=str(uuid4()),
        token=str(uuid4()),
        attempt_id=str(uuid4()),
        request=Intake(
            format="studio-extract/1",
            handler=offer.route,
            stage="extraction",
            manifest_id=store.save_link(offer.model_dump()),
            streams=["hands"],
            total=len(offer.clips),
        ),
    )


@pytest.mark.parametrize("route", ["raw", "video"])
def test_intake(tmp_path: Path, route: Literal["raw", "video"]) -> None:
    root = tmp_path / "inputs"
    review = fixtures(root, route)
    original = {p.name: p.read_bytes() for p in root.iterdir()}
    store = LocalStore(tmp_path / "managed")
    offer = inspect(root, store, review, "demo")
    assert len(offer.clips) == 8 and offer.duplicates == 1
    assert inspect(root, store, review, "demo") == offer
    for edit in (
        {"authorized": False},
        {"authorized": 1},
        {"permission": "unknown"},
        {"use": "evaluation"},
        {"authorized": None},
    ):
        with pytest.raises((ValueError, StorageError)):
            inspect(root, store, Review.model_validate({**review.model_dump(), **edit}), "demo")
    entry = review.clips[0]
    for bad in ({"label": "invalid"}, {"sha256": "0" * 64}, {"signer": "different"}):
        with pytest.raises((ValueError, StorageError)):
            inspect(
                root,
                store,
                Review.model_validate(
                    {
                        **review.model_dump(),
                        "clips": [entry.model_dump(), {**entry.model_dump(), **bad}],
                    }
                ),
                "demo",
            )
    missing = review.model_copy(
        update={"clips": [entry.model_copy(update={"signer": None}), review.clips[1]]}
    )
    checked = inspect(root, store, missing, "demo")
    assert checked.unmatched == 1 and checked.excluded == int(route == "video")
    assert {p.name: p.read_bytes() for p in root.iterdir()} == original


def test_failed_unit_and_reuse(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    root = tmp_path / "raw"
    store = LocalStore(tmp_path / "managed")
    offer = inspect(root, store, fixtures(root, "raw"), "demo")
    job = claim(store, offer)

    def report(done: int, total: int) -> None:
        assert 1 <= done <= total

    original = LocalStore.verify

    def unavailable(self: LocalStore, key: str) -> Artifact:
        if key == offer.clips[2].id:
            raise StorageError("missing")
        return original(self, key)

    with patch.object(LocalStore, "verify", unavailable):
        result = extract(job, report)
        assert isinstance(result, FailedClips) and result.ordinals == [2]
    retry = extract(claim(store, offer), report)
    assert isinstance(retry, bytes)
    rows = Published.model_validate_json(retry).units
    assert [u.ordinal for u in rows if not u.cached] == [2]
    again = extract(claim(store, offer), report)
    assert isinstance(again, bytes)
    assert all(
        u.cached and u.version == rows[i].version
        for i, u in enumerate(Published.model_validate_json(again).units)
    )
    with pytest.raises(ValueError):
        extract(
            job.model_copy(
                update={"request": job.request.model_copy(update={"streams": ["pose"]})}
            ),
            report,
        )


def test_invalid_arrays() -> None:
    for a in (
        np.ones((30, 126), np.float32),
        np.zeros((2, 21, 3), np.float32),
        np.ones((4, 63), np.float64),
        np.full((5, 63), np.nan, np.float32),
        np.full((12, 63), 8, np.float32),
    ):
        f = BytesIO()
        np.save(f, a)
        with pytest.raises(ValueError):
            points(f.getvalue())


def test_manifest_size_separate_from_smoke(tmp_path: Path) -> None:
    from signlab_worker.runner import persist

    data = b"a" * 9000
    with pytest.raises(ValueError):
        persist(tmp_path, data)
    key = persist(tmp_path, data, limit=131072)
    assert (tmp_path / key).read_bytes() == data
    with pytest.raises(ValueError):
        persist(tmp_path, b"x" * 131073, limit=131072)
