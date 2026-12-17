"""Create a separate training review of the approved PopSign development partitions."""

import argparse
import hashlib
import json
import sys
from io import BytesIO
from pathlib import Path

import numpy as np
from signlab_storage import LocalStore, StorageError
from signlab_storage.files import checked, private_path, write_record
from signlab_storage.records import check_id

from signlab_worker.extraction.pipeline import read_index
from signlab_worker.extraction.popsign import CREDIT, Inventory
from signlab_worker.extraction.popsign_selection import FORMAT, open_selected
from signlab_worker.extraction.views import primary_hand

from .eligibility import MIN_OBSERVATIONS, _hash
from .inputs import LABELS
from .records import create_directory


def project(root: Path, output: Path, *, selection: str) -> Path:
    """Bind the operator's approved selection to an ordered, private train/val manifest."""
    root = private_path(checked(root.absolute()))
    check_id(selection)
    if checked(root / "selected.receipt").read_text("ascii") != selection:
        raise ValueError("Selection changed since review")
    store = LocalStore(checked(root / "store"))
    index = read_index(store, selection, FORMAT)
    splits = index["splits"]
    if (
        not isinstance(splits, dict)
        or set(splits) != {"train", "val", "test"}
        or not all(isinstance(group, dict) for group in splits.values())
        or index["attribution"] != CREDIT
        or index["purpose"] != "extraction-only"
    ):
        raise ValueError("Expected the reviewed extraction")
    # Verify membership without opening any test clip or looking up its label.
    total = sum(len(group) for group in splits.values())
    if (
        len({key for group in splits.values() for key in group}) != total
        or len({ref for group in splits.values() for ref in group.values()}) != total
    ):
        raise ValueError("Repeated recording or landmark reference")
    destination = create_directory(output)
    inventory = Inventory({}, set(), set())
    rows = []
    for name, partition in (("train", "train"), ("val", "validation")):
        for source, streams in open_selected(store, selection, split=name):
            inventory.add(source)
            record = str(source["recording_id"])
            if (
                source["origin"] != "licensed"
                or source["permission_id"] != "popsign-cc-by-4"
                or source["session_id"] is not None
                or source["split"] != name
                or source["purpose"] != "extraction-only"
            ):
                raise ValueError("Unexpected source review")
            track = primary_hand(streams["hands"])
            if len(track) < MIN_OBSERVATIONS or not np.isfinite(track).all():
                raise ValueError("Invalid selected hand")
            buffer = BytesIO()
            np.save(buffer, track, allow_pickle=False)
            raw = buffer.getvalue()
            clip = splits[name][record]
            check_id(clip)
            write_record(destination / f"{clip}.npy", raw)
            rows.append(
                {
                    "artifact_id": clip,
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "label": source["label"],
                    "partition": partition,
                    "signer_id": source["signer_id"],
                    "session_id": None,
                    "recording_id": record,
                    "source_manifest_sha256": clip,
                    "origin": "licensed",
                    "permission_id": "popsign-cc-by-4",
                    "permitted_use": "training",
                    "route": "primary-hand",
                    "pose": "present" if any(f.pose for f in streams["pose"].frames) else "missing",
                }
            )
    if len(rows) != len(splits["train"]) + len(splits["val"]):
        raise ValueError("Incomplete development projection")
    manifest = {
        "format": "signlab-centering-popsign/1",
        "dataset_id": f"popsign-{selection}",
        "split_id": "popsign-signer-v1",
        "purpose": "development",
        "review_id": _hash([selection, rows]),
        "label_order": LABELS,
        "samples": rows,
    }
    path = destination / "manifest.json"
    write_record(path, json.dumps(manifest, separators=(",", ":"), sort_keys=True).encode())
    return path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--approved-training-selection", required=True, metavar="SHA256")
    args = parser.parse_args()
    try:
        project(args.root, args.output, selection=args.approved_training_selection)
    except (ValueError, KeyError, OSError, StorageError, TypeError):
        print("PopSign projection failed. Verify selection, store and output.", file=sys.stderr)
        return 1
    print("Wrote the private PopSign development projection.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
