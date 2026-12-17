"""Read one private PopSign ASL v1 game TAR without writing extracted videos."""

import hashlib
import io
import os
import re
import tarfile
from collections.abc import Iterator
from pathlib import Path, PureWindowsPath

from signlab_storage import StorageError
from signlab_storage.files import checked, private_path

_LABELS = {"hello", "no", "please", "thankyou", "yes"}
_MAX_ARCHIVE = 32 * 1024**3
_MAX_CLIP = 256 * 1024**2
_MAX_ENTRIES = 4096
_MAX_HEADER = 64 * 1024


class _HeaderReader(io.BufferedReader):
    """Bound extension reads before tarfile parses PAX and GNU metadata."""

    _remaining = 8 * 1024**2

    def read(self, size: int | None = -1) -> bytes:
        if size is None or not 0 <= size <= min(_MAX_HEADER, self._remaining):
            raise ValueError("Excessive TAR metadata")
        self._remaining -= size
        return super().read(size)

    def clip(self, offset: int, size: int) -> bytes:
        self.seek(offset)
        data = super().read(size)
        if len(data) != size:
            raise ValueError("Truncated clip")
        return data


def _name(name: str) -> str:
    parts = [part for part in name.split("/") if part != "."]
    if (
        not parts
        or len(name) > 1024
        or "\\" in name
        or PureWindowsPath(name).drive
        or not name.isprintable()
        or any(part in ("", "..") for part in parts)
    ):
        raise ValueError("Unsafe TAR path")
    return "/".join(parts)


def _identities(basename: str, label: str) -> tuple[str, str]:
    boundary = f"-{label}-"
    if not basename.endswith(".mp4") or basename.count(boundary) != 1:
        raise ValueError("Unexpected PopSign clip")
    participant, recording = basename[:-4].split(boundary)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:+]{0,127}", participant) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9._:+-]{0,255}", recording
    ):
        raise ValueError("Invalid PopSign identity")
    # Preserve the original SignLab participant ID across signs and source splits.
    signer = hashlib.sha256(b"signlab.external.popsign/1\0participant\0")
    for token in (b"popsign-asl", b"1.0.0", participant.encode("ascii")):
        signer.update(len(token).to_bytes(8, "big"))
        signer.update(token)
    member = hashlib.sha256(b"signlab.external.popsign/1\0member\0" + basename.encode("ascii"))
    return "participant_" + signer.hexdigest()[:32], member.hexdigest()


def _index(source: _HeaderReader, label: str) -> list[tuple[str, str, int, int]]:
    size = os.fstat(source.fileno()).st_size
    if size > _MAX_ARCHIVE or size % tarfile.BLOCKSIZE:
        raise ValueError("Invalid TAR size")
    names: set[str] = set()
    files: set[str] = set()
    clips = []
    with tarfile.open(fileobj=source, mode="r:", errors="strict") as archive:
        for member in archive:
            name = _name(member.name)
            if len(names) >= _MAX_ENTRIES or name.casefold() in names:
                raise ValueError("Duplicate or excessive TAR entries")
            names.add(name.casefold())
            if member.isdir() and member.size == 0:
                continue
            if (
                member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE)
                or member.issparse()
                or not 0 < member.size <= _MAX_CLIP
                or member.offset_data + member.size > size
            ):
                raise ValueError("Invalid TAR member")
            basename = name.rsplit("/", 1)[-1]
            if basename.casefold() in files:
                raise ValueError("Repeated clip in TAR")
            files.add(basename.casefold())
            signer, key = _identities(basename, label)
            clips.append((signer, key, member.offset_data, member.size))

        # tarfile treats a bad later header or a single zero block as an ordinary EOF.
        # Require both terminator blocks and reject trailing data before yielding anything.
        remaining = size - archive.offset
        if not clips or not 2 * tarfile.BLOCKSIZE <= remaining <= _MAX_HEADER:
            raise ValueError("Missing clips or invalid TAR footer")
        source.seek(archive.offset)
        if source.read(remaining) != bytes(remaining):
            raise ValueError("Invalid TAR footer")
    return clips


def iter_clips(path: Path, label: str) -> Iterator[tuple[str, str, bytes]]:
    """Validate a whole archive, then yield opaque signer ID, member ID and one MP4."""
    if label not in _LABELS:
        raise ValueError("Unsupported PopSign label")
    try:
        source = private_path(checked(path.absolute()))
        if not source.is_file():
            raise ValueError("Missing TAR")
        with _HeaderReader(io.FileIO(source, "rb")) as reader:
            for signer, key, offset, size in _index(reader, label):
                yield signer, key, reader.clip(offset, size)
    except (OSError, StorageError, ValueError, tarfile.TarError, OverflowError, RecursionError):
        raise ValueError("Invalid PopSign archive") from None
