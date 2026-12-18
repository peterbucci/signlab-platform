"""Bind synchronized #75 streams to the exact development review used in #99."""

import hashlib
from collections.abc import Iterator
from io import BytesIO
from pathlib import Path

import numpy as np
from signlab_storage import LocalStore
from signlab_storage.files import checked, private_path

from signlab_worker.extraction.pipeline import read_index
from signlab_worker.extraction.popsign import CREDIT, Inventory
from signlab_worker.extraction.popsign_clip import reopen
from signlab_worker.extraction.popsign_selection import FORMAT
from signlab_worker.extraction.streams import Stream
from signlab_worker.extraction.views import primary_hand
from signlab_worker.training.eligibility import audit, read_bounded
from signlab_worker.training.inputs import Manifest, _check_split
from signlab_worker.training.splits import SplitReceipt, digest_json

# Published in ARCHITECTURE_RESULTS.md. The reviewed training selection binds each
# recording to its licensed #75 clip manifest, which identifies both landmark streams.
SPLIT_SHA256 = "12f1fbd5240680990977a5216d813dc14d8d09c8f748a287878f17802d357eb5"
MEMBERSHIP_SHA256 = "5db47507976c1c50efb4530d61938d6e5e5c85a2b3dc92be1d1770c97791d777"


def reviewed(manifest: Path, receipt: Path, split_sha256: str) -> Manifest:
    """Recheck explicit training permissions, grouped membership and original hand bytes."""
    if split_sha256 != SPLIT_SHA256:
        raise ValueError("Expected the reviewed #99 split")
    frozen = SplitReceipt.verified(read_bounded(receipt, 8_000_000), split_sha256)
    if frozen.scope != "development-only" or frozen.eligible_sha256 != MEMBERSHIP_SHA256:
        raise ValueError("Expected the #99 development cohort")
    result = audit(manifest, split="popsign-signer-v1", expected=frozen, require_receipt=True)
    frozen.require_arm(result.v2)
    return result.v2


def clips(root: Path, manifest: Manifest) -> Iterator[tuple[Stream, Stream]]:
    """Verify the selection before reading streams. Never resolve a provider test clip."""
    _check_split(manifest)
    if (
        manifest.format != "signlab-desktop-popsign/1"
        or manifest.plan != "signlab-desktop-preprocessing/2"
        or digest_json([s.model_dump() for s in manifest.samples]) != MEMBERSHIP_SHA256
    ):
        raise ValueError("Unexpected training projection")
    root = private_path(checked(root.absolute()))
    selection = manifest.dataset_id.removeprefix("popsign-")
    if read_bounded(root / "selected.receipt", 64) != selection.encode("ascii"):
        raise ValueError("Changed extraction selection")
    store = LocalStore(checked(root / "store"))
    index = read_index(store, selection, FORMAT)
    groups = index.get("splits")
    if (
        index.get("attribution") != CREDIT
        or index.get("purpose") != "extraction-only"
        or not isinstance(groups, dict)
        or groups.keys() != {"train", "val", "test"}
        or not all(isinstance(group, dict) for group in groups.values())
    ):
        raise ValueError("Unexpected selection metadata")
    for partition, name in (("train", "train"), ("validation", "val")):
        expected = {
            row.recording_id: row.artifact_id
            for row in manifest.samples
            if row.partition == partition
        }
        if (
            expected != groups[name]
            or expected.keys() & groups["test"].keys()
            or set(expected.values()).intersection(groups["test"].values())
        ):
            raise ValueError("Changed development membership or test overlap")

    inventory = Inventory({}, set(), set())
    for row in manifest.samples:
        # reopen checks both payloads, their recording, extraction and shared timeline.
        source, streams = reopen(store, row.artifact_id)
        inventory.add(source)
        if (
            source["recording_id"] != row.recording_id
            or source["signer_id"] != row.signer_id
            or source["session_id"] != row.session_id
            or source["label"] != row.label
            or source["split"] != ("train" if row.partition == "train" else "val")
            or source["permission_id"] != "popsign-cc-by-4"
            or source["origin"] != "licensed"
            or source["purpose"] != "extraction-only"
        ):
            raise ValueError("Streams do not match the reviewed recording")
        # Reproduce the exact projection from training.popsign without writing another NPY.
        projection = BytesIO()
        np.save(projection, primary_hand(streams["hands"]), allow_pickle=False)
        if hashlib.sha256(projection.getbuffer()).hexdigest() != row.sha256:
            raise ValueError("Primary hand differs from #99")
        yield streams["hands"], streams["pose"]
