import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from signlab_contracts.generate import job_contracts, synthetic_contracts
from signlab_contracts.jobs import Completion, Receipt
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

    for name, expected in job_contracts().items():
        assert (CONTRACTS / "jobs" / name).read_bytes() == expected.encode()


def test_parity(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("SIGNLAB_RESULTS", str(tmp_path))
    result = cli(FIXTURE)
    assert result.returncode == 0
    expected = SyntheticOutput.model_validate_json(result.stdout)
    assert expected.deltas == [6, -4, 0, 1]
    calls: list[str] = []
    key = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    task = {
        "stage": "preprocessing",
        "format": "signlab-job/1",
        "handler": "synthetic",
        "manifest": json.loads(FIXTURE.read_bytes()),
        "threads": 1,
        "max_attempts": 2,
        "extraction_id": "fixture:points:1",
        "plan": "fixture:deltas:1",
        "split_id": "fixture:split:1",
    }
    manifest = tmp_path / "fixture.json"
    manifest.write_text(json.dumps(task))
    assert cli(manifest).stdout == result.stdout

    def reply(route: str, data: bytes = b"") -> bytes:
        calls.append(route)
        if route == "/queue/claim":
            return json.dumps(
                {"job_id": key, "attempt_id": key, "token": key, "request": task}
            ).encode()
        if route.endswith("/progress"):
            progress = json.loads(data)
            assert progress["format"] == "signlab-progress/1"
            assert progress["completed"] in (1, 4) and progress["total"] == 4
            return b""
        if route.endswith("/heartbeat"):
            assert json.loads(data) == {"token": key}
            return b""
        proof = Completion.model_validate_json(data)
        raw = (tmp_path / proof.sha256).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == proof.sha256
        assert Receipt.model_validate_json(raw).result == expected
        return b""

    monkeypatch.setattr(runner, "post", reply)
    runner.consume_once()
    assert calls == [
        "/queue/claim",
        f"/queue/{key}/progress",
        f"/queue/{key}/progress",
        f"/queue/{key}/heartbeat",
        f"/queue/{key}/complete",
    ]


def test_no_clobber(tmp_path: Path) -> None:
    payload = b"new"
    destination = tmp_path / hashlib.sha256(payload).hexdigest()
    destination.write_bytes(b"prior")
    with pytest.raises(ValueError):
        runner.persist(tmp_path, payload)
    assert destination.read_bytes() == b"prior"
    assert runner.persist(tmp_path, b"other") == runner.persist(tmp_path, b"other")


@pytest.mark.parametrize("samples", [[], [1], [True, 2], [1, 1001], [0] * 65])
def test_reject_bad_samples(tmp_path: Path, samples: list[int]) -> None:
    path = tmp_path / "invalid.json"
    path.write_bytes(json.dumps({"format": "signlab-synthetic/1", "samples": samples}).encode())
    result = cli(path)
    assert result.returncode == 2
    assert not result.stdout
    assert json.loads(result.stderr) == {"error": "invalid_manifest"}
