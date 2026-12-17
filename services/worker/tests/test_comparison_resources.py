import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from signlab_worker.comparison import resources


@pytest.mark.skipif(sys.platform not in ("win32", "linux", "darwin"), reason="Unsupported OS")
def test_native_peak_includes_process_and_never_decreases() -> None:
    before = resources.peak_bytes()
    assert isinstance(before, int)
    assert before >= 1024 * 1024
    assert resources.peak_bytes() >= before


@pytest.mark.parametrize(("platform", "expected"), [("linux", 1536 * 1024), ("darwin", 1536)])
def test_peak_rss_units(monkeypatch: pytest.MonkeyPatch, platform: str, expected: int) -> None:
    usage = Mock(return_value=SimpleNamespace(ru_maxrss=1536))
    api = SimpleNamespace(getrusage=usage, RUSAGE_SELF=0)
    monkeypatch.setitem(sys.modules, "resource", api)
    monkeypatch.setattr(resources, "sys", SimpleNamespace(platform=platform))
    assert resources.peak_bytes() == expected
    usage.assert_called_once_with(api.RUSAGE_SELF)


def test_unknown_peak_units_fail_explicitly(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(resources, "sys", SimpleNamespace(platform="unknown"))
    with pytest.raises(NotImplementedError):
        resources.peak_bytes()
