"""Write a small, deterministic, wholly synthetic development split for a smoke run."""

import hashlib
from pathlib import Path

import numpy as np

from signlab_worker.desktop_preprocessing import DesktopVersion

from .inputs import LABELS, Manifest, Sample
from .records import create_directory


def write_example(directory: Path, plan: DesktopVersion) -> Path:
    directory = create_directory(directory)
    rng = np.random.default_rng(123)
    rows = []
    for i in range(20):
        group, label = divmod(i, len(LABELS))
        points = rng.uniform(-0.05, 0.05, (10 + i * 2, 21, 3)).astype(np.float32)
        points[:, 9, 1] += 0.15
        points[:, 4 * (label + 1), 0] += np.linspace(0, 0.2, len(points))
        artifact = f"clip-{i}"
        path = directory / f"{artifact}.npy"
        with path.open("xb") as stream:
            np.save(stream, points, allow_pickle=False)
        rows.append(
            Sample(
                artifact_id=artifact,
                sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                label=LABELS[label],
                partition="train" if group < 3 else "validation",
                signer_id=f"signer-{group}",
                session_id=f"session-{group}",
                recording_id=f"recording-{i}",
            )
        )
    spec = Manifest(
        format="signlab-desktop-training/1",
        dataset_id="synthetic-1",
        purpose="development",
        plan=f"signlab-desktop-preprocessing/{plan[1:]}",
        label_order=LABELS,
        split_id="groups-1",
        samples=tuple(rows),
    )
    path = directory / "manifest.json"
    path.write_text(spec.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return path
