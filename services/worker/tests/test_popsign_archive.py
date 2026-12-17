"""Synthetic PopSign-shaped TARs. No downloads or participant data."""

import gzip
import io
import tarfile
from pathlib import Path

import pytest

from signlab_worker.extraction import popsign_archive as archive

_NAME = "studyX.101-hello-2001_02_03_12_00_00.000-0.mp4"


def _tar(path: Path, *entries: tuple[str, bytes, bytes]) -> Path:
    with tarfile.open(path, "w:") as output:
        for name, kind, data in entries:
            item = tarfile.TarInfo(name)
            item.type = kind
            item.size = len(data)
            output.addfile(item, io.BytesIO(data))
    return path


def test_one_clip_at_a_time_and_stable_signer(tmp_path: Path) -> None:
    body = b"fixture" * 20_000
    path = _tar(
        tmp_path / "one.tar",
        ("folder/", tarfile.DIRTYPE, b""),
        ("./folder/" + _NAME, tarfile.REGTYPE, body),
        ("studyX.101-hello-2.mp4", tarfile.AREGTYPE, b"next"),
        ("studyX.102-hello-2.mp4", tarfile.REGTYPE, b"other"),
    )
    second = _tar(
        tmp_path / "two.tar",
        ("a" * 105 + "/studyX.101-thankyou-3.mp4", tarfile.REGTYPE, b"another"),
    )
    original = {file: file.read_bytes() for file in tmp_path.iterdir()}
    clips = list(archive.iter_clips(path, "hello"))
    assert [data for _, _, data in clips] == [body, b"next", b"other"]
    assert list(archive.iter_clips(path, "hello")) == clips
    clips.extend(archive.iter_clips(second, "thankyou"))
    assert clips[0][0] == "participant_2c021eea5de71cadeda8b958228933ee"
    assert clips[0][0] == clips[1][0] == clips[3][0] != clips[2][0]
    assert len({key for _, key, _ in clips if len(key) == 64}) == 4
    assert {file: file.read_bytes() for file in tmp_path.iterdir()} == original


@pytest.mark.parametrize(
    "name,kind,payload",
    [
        ("../" + _NAME, tarfile.REGTYPE, b"x"),
        ("/" + _NAME, tarfile.REGTYPE, b"x"),
        ("C:/" + _NAME, tarfile.REGTYPE, b"x"),
        ("folder\\" + _NAME, tarfile.REGTYPE, b"x"),
        ("link", tarfile.SYMTYPE, b""),
        ("hardlink", tarfile.LNKTYPE, b""),
        ("fifo", tarfile.FIFOTYPE, b""),
        ("folder/" + _NAME, tarfile.REGTYPE, b"duplicate"),
        ("./" + _NAME.upper(), tarfile.REGTYPE, b"case"),
        ("signer-yes-1.mp4", tarfile.REGTYPE, b"wrong sign"),
        ("signer-hello-1-hello-2.mp4", tarfile.REGTYPE, b"ambiguous"),
        ("signer-with-dash-hello-1.mp4", tarfile.REGTYPE, b"bad token"),
        ("signer-hello-1.mp4", tarfile.REGTYPE, b""),
        ("readme.txt", tarfile.REGTYPE, b"other"),
    ],
)
def test_reject_all_before_yielding_first(
    tmp_path: Path, name: str, kind: bytes, payload: bytes
) -> None:
    path = _tar(tmp_path / "private.tar", (_NAME, tarfile.REGTYPE, b"ok"), (name, kind, payload))
    with pytest.raises(ValueError, match="^Invalid PopSign archive$"):
        next(archive.iter_clips(path, "hello"))


def test_footer_and_uncompressed_format(tmp_path: Path) -> None:
    path = _tar(tmp_path / "private.tar", (_NAME, tarfile.REGTYPE, b"x"))
    tar = path.read_bytes()
    for malformed in (
        tar[:513],
        tar[:1024],
        tar[:1536],
        tar[:1024] + b"bad header" + tar[1034:],
        tar + tar,
        bytes(len(tar)),
        gzip.compress(tar).ljust(len(tar), b"\0"),
    ):
        path.write_bytes(malformed)
        with pytest.raises(ValueError, match="Invalid PopSign archive"):
            next(archive.iter_clips(path, "hello"))


def test_size_and_label_bounds(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = _tar(tmp_path / "private.tar", (_NAME, tarfile.REGTYPE, b"xxx"))
    with pytest.raises(ValueError, match="Unsupported"):
        next(archive.iter_clips(path, "unknown"))
    for key, limit in (("_MAX_ARCHIVE", 1024), ("_MAX_CLIP", 2), ("_MAX_ENTRIES", 0)):
        with monkeypatch.context() as patch:
            patch.setattr(archive, key, limit)
            with pytest.raises(ValueError, match="Invalid PopSign archive"):
                next(archive.iter_clips(path, "hello"))
    _tar(path, ("metadata", tarfile.XHDTYPE, bytes(65537)))
    with pytest.raises(ValueError, match="Invalid PopSign archive"):
        next(archive.iter_clips(path, "hello"))
