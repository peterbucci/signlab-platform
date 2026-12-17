"""Exercise the actual split and feature cache with generated clips and no model fits."""

import json
from dataclasses import replace
from pathlib import Path
from shutil import copytree

import pytest
from signlab_contracts.presets import presets
from signlab_storage import LocalStore, StorageError

from signlab_worker.comparison.fit import check_examples
from signlab_worker.comparison.metrics import SEEDS
from signlab_worker.comparison.protocol import definition, freeze, verify
from signlab_worker.features.batch import prepare_desktop
from signlab_worker.training.eligibility import audit
from signlab_worker.training.example import write_example
from signlab_worker.training.inputs import LABELS
from signlab_worker.training.registry import FAMILIES
from signlab_worker.training.splits import digest_json

Frozen = tuple[Path, LocalStore, str]


@pytest.fixture(scope="module")
def frozen(tmp_path_factory: pytest.TempPathFactory) -> Frozen:
    tmp_path = tmp_path_factory.mktemp("comparison")
    raw = write_example(tmp_path / "source", "v2")
    approved = audit(raw, split="groups-1").split
    receipt = tmp_path / "approved.json"
    receipt.write_bytes(approved.canonical())
    study = tmp_path / "study"
    store = LocalStore(tmp_path / "store")
    pin = freeze(study, store, raw, "groups-1", receipt, approved.sha256)
    return study, store, pin


def test_all_cells_use_the_reviewed_v2_cache(frozen: Frozen) -> None:
    _, store, _ = frozen
    source, plan = verify(*frozen)
    assert plan["counts"] == {"train": 15, "validation": 5}
    assert plan["labels"] == list(LABELS)
    assert plan["feature_plan_sha256"] == presets()["A"].sha256
    assert set(plan["settings"]) == {f"{family}-{seed}" for family in FAMILIES for seed in SEEDS}
    for job in plan["settings"].values():
        assert job["dataset_version"] == plan["version"]
        assert job["receipt_sha256"] == source.receipt.sha256
        assert job["plan"] == "v2"
    data = prepare_desktop(
        store, presets()["A"], source, version=plan["version"], desktop_version="v2"
    )
    check_examples(data, source.manifest, plan["feature_bytes_sha256"])
    # Swapping labels preserves all classes and every input byte.
    x, y = data.validation
    relabeled = replace(data, validation=(x, y[::-1]))
    with pytest.raises(ValueError, match="label"):
        check_examples(relabeled, source.manifest, plan["feature_bytes_sha256"])
    data.train[0][0, 0, 0] += 1
    with pytest.raises(ValueError, match="input matrix"):
        check_examples(data, source.manifest, plan["feature_bytes_sha256"])


@pytest.mark.parametrize("change", ["plan", "membership", "raw_ids", "protocol"])
def test_reject_substitution_after_freeze(frozen: Frozen, change: str, tmp_path: Path) -> None:
    original, store, pin = frozen
    study = copytree(original, tmp_path / "study")
    path = study / ("protocol.json" if change == "protocol" else "projection.json")
    data = json.loads(path.read_bytes())
    if change == "plan":
        data["manifest"]["plan"] = "signlab-desktop-preprocessing/1"
    elif change == "membership":
        data["manifest"]["samples"].pop(0)
    elif change == "raw_ids":
        data["raw_ids"].reverse()
    else:
        data["selection"]["min_gain_pp"] = 0
    path.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(ValueError):
        verify(study, store, pin)


def test_corrupt_cache_bytes_never_reach_the_trainer(frozen: Frozen, tmp_path: Path) -> None:
    source, plan = verify(*frozen)
    copied = copytree(frozen[0].parent / "store", tmp_path / "store")
    file = copied / plan["version"] / "data"
    with file.open("r+b") as handle:
        first = handle.read(1)
        handle.seek(0)
        handle.write(bytes([first[0] ^ 1]))
    with pytest.raises(StorageError, match="changed"):
        prepare_desktop(
            LocalStore(copied),
            presets()["A"],
            source,
            version=plan["version"],
            desktop_version="v2",
        )


@pytest.mark.parametrize("group", ["signer_id", "session_id"])
def test_reject_group_overlap_even_with_matching_row_digest(frozen: Frozen, group: str) -> None:
    source, plan = verify(*frozen)
    rows = list(source.manifest.samples)
    assert rows[0].partition == "train" and rows[-1].partition == "validation"
    rows[-1] = rows[-1].model_copy(update={group: getattr(rows[0], group)})
    manifest = source.manifest.model_copy(update={"samples": tuple(rows)})
    receipt = source.receipt.model_copy(
        update={"eligible_sha256": digest_json([row.model_dump() for row in rows])}
    )
    with pytest.raises(ValueError, match="both partitions"):
        definition(
            replace(source, manifest=manifest, receipt=receipt),
            plan["version"],
            plan["feature_bytes_sha256"],
            None,
        )
