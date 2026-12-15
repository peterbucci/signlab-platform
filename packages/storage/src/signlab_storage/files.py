"""Local filesystem policy and atomic publication primitives."""

import hashlib
import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path, PureWindowsPath
from tempfile import NamedTemporaryFile

from .records import Artifact, StorageError

CHECKOUT = Path(__file__).resolve().parents[4]


@contextmanager
def storage_errors() -> Iterator[None]:
    try:
        yield
    except FileNotFoundError as error:
        raise StorageError("missing") from error
    except (ValueError, TypeError, KeyError, RuntimeError) as error:
        raise StorageError("invalid_metadata") from error
    except OSError as error:
        raise StorageError("io_error") from error


def disjoint(a: Path, b: Path) -> None:
    if a.is_relative_to(b) or b.is_relative_to(a):
        raise StorageError("overlap")


def private_path(path: Path) -> Path:
    resolved = path.resolve()
    disjoint(resolved, CHECKOUT)
    if any((parent / ".git").exists() for parent in (resolved, *resolved.parents)):
        raise StorageError("checkout")
    return resolved


def checked(path: Path) -> Path:
    # Approved roots are canonical. Recheck parents, including junctions, on every use.
    if path.is_symlink() or path.is_junction() or path.resolve() != path:
        raise StorageError("unsafe_path")
    return path


def source_path(root: Path, relative: str) -> Path:
    # Use one portable spelling. Reject drive-relative names, streams and UNC on POSIX too.
    if not isinstance(relative, str) or "\\" in relative or ":" in relative or "\0" in relative:
        raise StorageError("unsafe_path")
    path = checked(root)
    for part in relative.split("/"):
        if not part or part.endswith((" ", ".")) or PureWindowsPath(part).is_reserved():
            raise StorageError("unsafe_path")
        path = checked(path / part)
    if not path.is_relative_to(root) or not stat.S_ISREG(path.stat().st_mode):
        raise StorageError("unsafe_path")
    return path


def fingerprint(path: Path) -> tuple[str, int]:
    with checked(path).open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        size = os.fstat(stream.fileno()).st_size
    return checksum, size


def verify_file(path: Path, artifact: Artifact) -> None:
    if fingerprint(path) != (artifact.sha256, artifact.size_bytes):
        raise StorageError("changed")


def write_record(path: Path, data: bytes, *, replace: bool = False) -> None:
    """Publish a complete small record. Only the operator's root pointer may change."""
    checked(path)
    temp: Path | None = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temp = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if replace:
            os.replace(temp, path)
        elif os.name == "nt":
            os.rename(temp, path)  # Windows refuses an existing destination.
        else:
            os.link(temp, path)
    except FileExistsError:
        if checked(path).read_bytes() != data:
            raise StorageError("conflict") from None
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)
