"""Integrate the frozen split, authorized registry, transforms and training reader."""

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest
from signlab_contracts.features import parse_plan
from signlab_contracts.presets import presets
from signlab_storage import LocalStore, Source, StorageError

from signlab_worker.extraction.streams import FrameStamp, Hand, Point, StreamBuilder
from signlab_worker.features import batch
from signlab_worker.features.__main__ import main
from signlab_worker.features.batch import Projection, build, prepare_desktop, read_batch
from signlab_worker.features.compatibility import for_plan
from signlab_worker.features.preview import preview_streams
from signlab_worker.features.registration import register_projection
from signlab_worker.training.eligibility import audit, read_local
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import prepare
from signlab_worker.training.runner import Cancelled


@pytest.fixture
def reviewed(tmp_path: Path) -> tuple[LocalStore, Projection]:
    path = write_example(tmp_path / "source", "v2")
    receipt = audit(path, split="groups-1").split
    store = LocalStore(tmp_path / "store")
    spec, ids = register_projection(store, source=path, split="groups-1", receipt=receipt)
    return store, Projection(spec, receipt, ids)


def test_desktop_cache_matches_fresh_trainer_inputs(
    reviewed: tuple[LocalStore, Projection], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store, source = reviewed
    plan = presets()["A"]
    first = build(store, plan, source)
    assert not first.cache_hit
    assert first.dataset.output.size_bytes == 20 * 30 * 126 * 4
    with monkeypatch.context() as patch:

        def unexpected(*args: object, **kwargs: object) -> None:
            pytest.fail("Cache hit recomputed a sample")

        patch.setattr(batch, "preprocess_desktop", unexpected)
        second = build(store, plan, source)
        assert second.cache_hit and first.dataset == second.dataset
    version = first.dataset.version
    cached = prepare_desktop(store, plan, source, version=version, desktop_version="v2")
    direct = prepare(
        source.manifest.model_dump_json().encode(),
        plan="v2",
        split="groups-1",
        read=lambda key: read_local(tmp_path / "source", key),
        check_cancelled=lambda: None,
    )
    for actual, target in zip(
        (*cached.train, *cached.validation), (*direct.train, *direct.validation), strict=True
    ):
        np.testing.assert_array_equal(actual, target)
    with pytest.raises(ValueError, match="Incompatible"):
        prepare_desktop(store, plan, source, version=version, desktop_version="v1")
    with pytest.raises(ValueError, match="unavailable"):
        prepare_desktop(store, plan, source, version="0" * 64, desktop_version="v2")
    monkeypatch.setattr(batch, "_code_digest", lambda rich: "f" * 64)
    assert build(store, plan, source).dataset.version != version


def test_changed_split_registration_and_source_fail_closed(
    reviewed: tuple[LocalStore, Projection], tmp_path: Path
) -> None:
    store, source = reviewed
    plan = presets()["A"]
    first = build(store, plan, source)
    reordered = source.manifest.model_copy(update={"samples": source.manifest.samples[::-1]})
    with pytest.raises(ValueError, match="frozen split"):
        build(store, plan, replace(source, manifest=reordered))
    with pytest.raises(ValueError, match="raw projection"):
        build(store, plan, replace(source, raw_ids=source.raw_ids[::-1]))
    with pytest.raises(ValueError, match="Incompatible"):
        build(store, presets()["B"], source)
    (tmp_path / "source" / "clip-0.npy").write_bytes(b"changed")
    with pytest.raises(StorageError, match="changed"):
        build(store, plan, source)
    with pytest.raises(StorageError, match="changed"):
        read_batch(store, plan, source, version=first.dataset.version, expected=for_plan(plan))


def test_interrupted_job_leaves_previous_version_readable(
    reviewed: tuple[LocalStore, Projection], tmp_path: Path
) -> None:
    store, source = reviewed
    current, old = presets()["A"], presets()["v1"]
    first = build(store, current, source)
    progress: list[int] = []

    def cancel() -> None:
        if len(progress) == 2:
            raise Cancelled

    with pytest.raises(Cancelled):
        build(store, old, source, progress=lambda i, n: progress.append(i), check_cancelled=cancel)
    assert progress == [1, 2]
    assert [p.name for p in (tmp_path / "store").iterdir() if p.is_dir()] == [first.dataset.version]
    assert build(store, current, source).cache_hit
    retry = build(store, old, source)
    assert not retry.cache_hit and retry.dataset.version != first.dataset.version
    assert build(store, old, source).cache_hit


def test_rich_batch_preserves_clock_and_masks(
    reviewed: tuple[LocalStore, Projection], tmp_path: Path
) -> None:
    store, source = reviewed
    root = tmp_path / "streams"
    root.mkdir()
    store.approve("aligned", root)
    files = []
    for sample in source.manifest.samples:
        key = sample.artifact_id
        hands = StreamBuilder("hands")
        raw = np.load(tmp_path / "source" / f"{key}.npy", allow_pickle=False)
        for i, frame in enumerate(raw):
            hand = Hand(tuple(Point(float(x), float(y), float(z)) for x, y, z in frame))
            hands.add(FrameStamp(i, i * 30_000), (hand,))
        (root / key).write_bytes(hands.finish().to_bytes())
        files.append(
            Source(
                key,
                "landmarks",
                origin="synthetic",
                permission_id="generated",
                extraction_version=key,
                permitted_uses=("training",),
            )
        )
    ids = tuple((item.artifact.id,) for item in store.register("aligned", files))
    aligned = replace(source, stream_ids=ids)
    plan = presets()["B"]
    preview = preview_streams(store, plan, ids[0][0], count=len(ids))
    built = build(store, plan, aligned)
    assert built.dataset.output.size_bytes == preview.estimated_bytes
    rows = read_batch(store, plan, aligned, version=built.dataset.version, expected=for_plan(plan))
    assert rows["values"].shape == (20, 30, 252)
    assert not rows.flags.writeable
    assert rows["valid"][:, :, :126].all() and not rows["valid"][:, :, 126:].any()
    assert np.isnan(rows["values"][:, :, 126:]).all()
    assert rows["time_us"][0, -1] == 270_000
    assert build(store, plan, aligned).cache_hit
    with pytest.raises(ValueError, match="Unrelated"):
        build(store, plan, replace(aligned, stream_ids=ids[::-1]))
    with pytest.raises(ValueError, match="one registration"):
        build(store, presets()["C"], aligned)

    # A reused extraction ID cannot disguise an unrelated hand or permission origin.
    mapping = tmp_path / "streams.json"
    receipt = tmp_path / "split.json"
    receipt.write_bytes(source.receipt.canonical())
    args = [
        "preview",
        "--manifest",
        str(tmp_path / "source" / "manifest.json"),
        "--store",
        str(tmp_path / "store"),
        "--preset",
        "B",
        "--streams",
        str(mapping),
        "--receipt",
        str(receipt),
        "--split",
        "groups-1",
        "--split-sha256",
        source.receipt.sha256,
    ]
    mapping.write_text(json.dumps(ids))
    assert main(args) == 0
    for wrong in (
        replace(files[0], origin="participant"),
        replace(files[0], relative_path="clip-1"),
    ):
        key = store.register("aligned", [wrong])[0].artifact.id
        mapping.write_text(json.dumps([(key,), *ids[1:]]))
        assert main(args) == 1


def test_cli_studio_recipe_and_bad_pin(
    reviewed: tuple[LocalStore, Projection], tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _, source = reviewed
    recipe = tmp_path / "plan.json"
    recipe.write_bytes(presets()["A"].canonical())
    receipt = tmp_path / "split.json"
    receipt.write_bytes(source.receipt.canonical())
    args = [
        "--manifest",
        str(tmp_path / "source" / "manifest.json"),
        "--store",
        str(tmp_path / "store"),
        "--plan",
        str(recipe),
        "--receipt",
        str(receipt),
        "--split",
        "groups-1",
        "--split-sha256",
        source.receipt.sha256,
    ]
    assert main(["preview", *args]) == 0
    preview = json.loads(capsys.readouterr().out)
    assert preview["valid"] == 3780 and preview["stages"][-1]["name"] == "standardize"
    for hit in (False, True):
        assert main(["build", *args]) == 0
        data = json.loads(capsys.readouterr().out)
        assert data["cache_hit"] is hit and data["bytes"] == preview["estimated_bytes"]
    assert main(["build", *args[:-1], "a" * 64]) == 1
    result = capsys.readouterr()
    assert not result.out and str(tmp_path) not in result.err
    recipe.write_bytes(b"[" * 3000 + b"]" * 3000)
    assert main(["preview", *args]) == 1
    assert "Traceback" not in capsys.readouterr().err


@pytest.mark.parametrize("value", ["true", "1.0", "false"])
def test_derivative_order_is_an_integer(value: str) -> None:
    with pytest.raises(ValueError, match="integer"):
        parse_plan(
            (
                '{"groups":[{"kind":"position","points":["primary.0"],"derivative":' + value + "}]}"
            ).encode()
        )
