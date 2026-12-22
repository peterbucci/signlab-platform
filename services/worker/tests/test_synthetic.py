import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from signlab_contracts.generate import synthetic_contracts
from signlab_contracts.synthetic import SyntheticOutput

from signlab_worker import runner

CONTRACTS = Path(__file__).resolve().parents[3] / "packages/contracts"
FIXTURE = CONTRACTS / "synthetic/manifest.json"


def cli(path: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "signlab_worker.runner", "--manifest", str(path)],
        env={
            **os.environ,
            "PYTHONPATH": os.pathsep.join(
                [str(Path(runner.__file__).resolve().parents[1]), str(CONTRACTS / "src")]
            ),
        },
        capture_output=True,
        check=False,
        text=True,
        timeout=15,
    )


def test_generated() -> None:
    for name, expected in synthetic_contracts().items():
        assert (FIXTURE.parent / name).read_bytes() == expected.encode()


def test_parity(monkeypatch: pytest.MonkeyPatch) -> None:
    result = cli(FIXTURE)
    assert result.returncode == 0
    expected = SyntheticOutput.model_validate_json(result.stdout)
    assert expected.deltas == [6, -4, 0, 1]
    calls: list[str] = []

    def reply(route: str, data: bytes = b"") -> bytes:
        calls.append(route)
        if route == "/queue/claim":
            return json.dumps(
                {"run_id": "a" * 32, "manifest": json.loads(FIXTURE.read_bytes())}
            ).encode()
        assert SyntheticOutput.model_validate_json(data) == expected
        return b""

    monkeypatch.setattr(runner, "post", reply)
    runner.consume_once()
    assert calls == ["/queue/claim", "/queue/" + "a" * 32 + "/complete"]


@pytest.mark.parametrize("samples", [[], [1], [True, 2], [1, 1001], [0] * 65])
def test_reject_bad_samples(tmp_path: Path, samples: list[int]) -> None:
    path = tmp_path / "invalid.json"
    path.write_bytes(json.dumps({"format": "signlab-synthetic/1", "samples": samples}).encode())
    result = cli(path)
    assert result.returncode == 2
    assert not result.stdout
    assert json.loads(result.stderr) == {"error": "invalid_manifest"}
