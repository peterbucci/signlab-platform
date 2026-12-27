"""Explicit worker-side inspection. Only selected files inside one read-only inbox."""

import hashlib
import json
import os
import sys
from io import BytesIO
from pathlib import Path
from typing import Literal, cast

import numpy as np
from pydantic import Field, field_validator
from signlab_contracts.intake import Development, Label, Name, Offer, SourceRef
from signlab_contracts.jobs import Digest, Wire
from signlab_storage import LocalStore, Source, StorageError
from signlab_storage.files import source_path, write_record
from signlab_storage.records import digest, encode

from .extraction.audit import Token
from .extraction.runtime import synthetic_video
from .runner import post


class Entry(Wire):
    partition: Literal["train", "validation"] | None = None
    file: str = Field(max_length=256)
    sha256: Digest
    label: Label
    signer: Token | None = None
    session: Token | None = None


class Review(Wire):
    training_permission: Token | None = None
    coordinates: Literal["unmirrored-image-xyz"] | None = None
    format: Literal["studio-review/1"]
    dataset: Name
    route: Literal["video", "raw"]
    origin: Literal["synthetic", "licensed", "participant"]
    permission: Token
    authorized: Literal[True]
    use: Literal["extraction"]
    clips: list[Entry] = Field(min_length=1, max_length=126)

    @field_validator("authorized", mode="before")
    @classmethod
    def explicit_approval(cls, value: object) -> bool:
        if value is not True:
            raise ValueError("authorization_required")
        return True


def points(data: bytes) -> tuple[bytes, int]:
    """No pickle, object arrays, trailing features, inferred timestamps or imputation."""
    src = BytesIO(data)
    if src.read(6) != b"\x93NUMPY":
        raise ValueError("not_npy")
    src.seek(0)
    # Bound the shape before NumPy allocates an array from untrusted dimensions.
    version = np.lib.format.read_magic(src)
    if version not in ((1, 0), (2, 0)):
        raise ValueError("unsupported_npy")
    read = (
        np.lib.format.read_array_header_1_0
        if version == (1, 0)
        else np.lib.format.read_array_header_2_0
    )
    shape, fortran, dtype = read(src)
    if (
        not shape
        or not 1 <= shape[0] <= 18000
        or shape[1:] not in ((63,), (21, 3))
        or fortran
        or dtype != np.dtype("<f4")
        or len(data) - src.tell() != shape[0] * 252
    ):
        raise ValueError("invalid_shape")
    xyz = np.frombuffer(data, dtype="<f4", offset=src.tell()).reshape(-1, 21, 3)
    if (
        not np.isfinite(xyz).all()
        or (np.abs(xyz) > 4).any()
        or (xyz[:, :, :2] < 0).any()
        or (xyz[:, :, :2] > 1).any()
        or (np.ptp(xyz[:, :, :2], axis=1) == 0).all(axis=1).any()
    ):
        raise ValueError("invalid_coordinates")
    out = BytesIO()
    np.save(out, xyz, allow_pickle=False)
    return out.getvalue(), len(xyz)


def group(key: str | None) -> str | None:
    if not key or key.lower() in {"none", "unknown", "missing", "unassigned", "null"}:
        return None
    return digest(key)


def inspect(root: Path, store: LocalStore, review: Review, alias: str) -> Offer:
    development = group(review.training_permission)
    if review.training_permission is not None and (not development or not review.coordinates):
        raise ValueError("missing_development_review")
    partitions: list[Literal["train", "validation"]] = []
    permission = group(review.permission)
    if not permission or not review.authorized:
        raise ValueError("denied")
    store.approve(alias, root)
    clips: list[SourceRef] = []
    seen: dict[str, tuple[str, str | None, str | None]] = {}
    sessions: dict[str, str] = {}
    sources: list[Source] = []
    pins: dict[str, str] = {}
    duplicate = excluded = unmatched = missing_files = 0
    for entry in review.clips:
        signer, session = group(entry.signer), group(entry.session)
        if development:
            if not entry.partition or not signer or not session:
                raise ValueError("missing_membership")
            partitions.append(entry.partition)
        elif entry.partition:
            raise ValueError("unauthorized_split")
        if session and signer and sessions.setdefault(session, signer) != signer:
            raise ValueError("conflicting_groups")
        if signer is None or session is None:
            unmatched += 1
        try:
            file = source_path(root, entry.file)
        except FileNotFoundError:
            missing_files += 1
            excluded += 1
            continue
        if not 0 < file.stat().st_size <= 64 * 1024 * 1024:
            raise ValueError("size")
        if entry.file in pins and pins[entry.file] != entry.sha256:
            raise ValueError("changed")
        pins[entry.file] = entry.sha256
        src = Source(
            entry.file,
            "recording" if review.route == "video" else "landmarks",
            permission_id=permission,
            origin=review.origin,
            permitted_uses=("extraction",),
        )
        art = store.register(alias, [src], dry_run=True, expected_sha256=pins)[0].artifact
        identity = (entry.label, signer, session)
        if art.sha256 in seen:
            if seen[art.sha256] != identity:
                raise ValueError("ambiguous_label")
            duplicate += 1
            continue
        seen[art.sha256] = identity
        if review.route == "video" and not (signer and session):
            excluded += 1
            continue
        frames = points(file.read_bytes())[1] if review.route == "raw" else None
        sources.append(src)
        clips.append(
            SourceRef(
                id=art.id,
                sha256=art.sha256,
                size=art.size_bytes,
                label=entry.label,
                signer=signer,
                session=session,
                frames=frames,
            )
        )
    if development and (excluded or duplicate):
        raise ValueError("incomplete_review")
    offer = Offer(
        development=Development(
            permission=development, coordinates="unmirrored-image-xyz", partitions=partitions
        )
        if development
        else None,
        format="studio-source/1",
        dataset=review.dataset,
        route=review.route,
        origin=review.origin,
        permission=permission,
        use="extraction",
        duplicates=duplicate,
        excluded=excluded,
        missing_files=missing_files,
        unmatched=unmatched,
        clips=clips,
    )
    store.register(alias, sources, expected_sha256=pins)
    return offer


def fixtures(root: Path, route: Literal["raw", "video"]) -> Review:
    """Generated input files only. Video contains moving shapes, never a participant."""
    root.mkdir(parents=True, exist_ok=True)
    entries: list[Entry] = []
    for i in range(8):
        if route == "raw":
            data = BytesIO()
            xyz = np.linspace(0.05, 0.82, 48 * 63, dtype=np.float32).reshape(
                48, 21, 3
            ) + np.float32(i / 100)
            np.save(data, xyz if i % 2 else xyz.reshape(48, 63), allow_pickle=False)
            raw = data.getvalue()
            name = f"input{i}.npy"
        else:
            raw = synthetic_video(i)
            name = f"input{i}.mp4"
        write_record(root / name, raw)
        entries.append(
            Entry(
                file=name,
                sha256=hashlib.sha256(raw).hexdigest(),
                label="hello" if i % 2 else "yes",
                signer=f"group{i}",
                session=f"session{i}",
            )
        )
    return Review(
        format="studio-review/1",
        dataset="Motion study " + route,
        route=route,
        origin="synthetic",
        permission="fixture-v1",
        authorized=True,
        use="extraction",
        clips=[*entries, entries[0]],
    )


def feature_fixture(root: Path) -> Review:
    """Explicit development groups for #24, independent of the extraction-only examples."""
    from .features.desktop import _example
    from .training.inputs import LABELS

    root.mkdir(parents=True, exist_ok=True)
    rows = []
    for i in range(21):
        stream = BytesIO()
        # Twenty complete examples and a deliberately short training sequence.
        np.save(stream, _example(20 + i if i < 20 else 7), allow_pickle=False)
        raw = stream.getvalue()
        name = f"example{i}.npy"
        write_record(root / name, raw)
        rows.append(
            Entry(
                file=name,
                label=cast(Label, LABELS[i % 5]),
                sha256=hashlib.sha256(raw).hexdigest(),
                signer=f"signer{i // 5}",
                session=f"session{i // 5}",
                partition="validation" if 15 <= i < 20 else "train",
            )
        )
    return Review(
        format="studio-review/1",
        dataset="Five signs development",
        origin="synthetic",
        route="raw",
        authorized=True,
        use="extraction",
        permission="fixture-extraction",
        training_permission="fixture-features",
        coordinates="unmirrored-image-xyz",
        clips=rows,
    )


def main(mode: str) -> None:
    base = Path(os.environ["SIGNLAB_RESULTS"])
    store = LocalStore(base / "managed")
    if mode == "tasks":
        from urllib.request import urlopen

        from .extraction.runtime import TASK_LOCK

        for pin in json.loads(TASK_LOCK.read_bytes())["tasks"]:
            if pin["task_kind"] not in {"hand_landmarker", "pose_landmarker"}:
                continue
            if not pin["source_url"].startswith("https://storage.googleapis.com/mediapipe-models/"):
                raise ValueError
            with urlopen(pin["source_url"], timeout=60) as reply:
                raw = reply.read(pin["size_bytes"] + 1)
            if "sha256:" + hashlib.sha256(raw).hexdigest() != pin["sha256"]:
                raise ValueError
            write_record(base / pin["filename"], raw)
        print("Pinned hand and pose tasks verified")
        return
    if mode == "fixtures":
        root = base / "generated"
        reviews = [fixtures(root, "raw"), fixtures(root, "video")]
    elif mode == "prepare-fixtures":
        root = base / "generated-features"
        reviews = [feature_fixture(root)]
    elif mode == "intake":
        root = Path("/inbox")
        path = source_path(root, "review.json")
        if path.stat().st_size > 100000:
            raise ValueError
        reviews = [Review.model_validate_json(path.read_bytes())]
        if reviews[0].origin == "synthetic":
            raise ValueError("reserved")
    else:
        raise ValueError
    for review in reviews:
        offer = inspect(root, store, review, mode)
        key = store.save_link(
            offer.model_dump(exclude={"development"} if not offer.development else set())
        )
        post("/queue/offer", encode({"digest": key}))
        print(
            f"Review ready. {len(offer.clips)} eligible, {offer.excluded} excluded, {offer.duplicates} duplicate, {offer.unmatched} unmatched."
        )


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except (OSError, ValueError, StorageError, RuntimeError):
        raise SystemExit(
            "Intake rejected. Check approval, hashes, labels, shapes, grouping, task files and stack availability."
        ) from None
