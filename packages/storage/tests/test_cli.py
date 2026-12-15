"""Exercise the same module entry point as a local researcher."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path


def test_private_cli(tmp_path: Path) -> None:
    def run(*args: str | Path, error: str | None = None) -> str:
        result = subprocess.run(
            [
                sys.executable,
                "-B",
                "-m",
                "signlab_storage",
                "--output",
                tmp_path / "private",
                *args,
            ],
            cwd=Path(__file__).resolve().parents[1] / "src",
            check=False,
            capture_output=True,
            text=True,
            timeout=20,
        )
        for private in (str(tmp_path).lower(), "sensitive", "private", "traceback", "clip.npy"):
            assert private not in (result.stdout + result.stderr).lower()
        if error:
            assert result.returncode == 1 and not result.stdout
            assert json.loads(result.stderr) == {"error": error}
        else:
            assert result.returncode == 0 and not result.stderr
        return result.stdout

    root = tmp_path / "sensitive"
    root.mkdir()
    (root / "clip.npy").write_bytes(b"sensitive coordinates")
    run("approve", "source", root)
    request = tmp_path / "sensitive.json"
    request.write_text(
        json.dumps(
            [
                {
                    "relative_path": "clip.npy",
                    "kind": "landmarks",
                    "permission_id": "sensitive",
                }
            ]
        )
    )
    preview = run("register", "source", request, "--dry-run")
    assert preview == run("register", "source", request)
    raw = json.loads(preview)[0]["id"]
    run("verify", raw)
    spec = {"clips": [{"landmarks_id": raw}], "plan": "v2", "code_sha": "a" * 40}
    request.write_text(json.dumps(spec))
    processed = tmp_path / "sensitive.bin"
    processed.write_bytes(b"sensitive processed output")
    publish = ("publish", request, processed, "--sha256")
    run(*publish, "a" * 64, error="changed")
    assert json.loads(run("lookup", request)) == {"status": "miss"}
    result = run(*publish, hashlib.sha256(processed.read_bytes()).hexdigest())
    assert result == run("lookup", request)
    run(*publish, "b" * 64, error="conflict")
    run("verify", json.loads(result)["output_id"])
    run("link", json.loads(result)["version"], "sensitive")
    run("remap", "source", root.rename(tmp_path / "relocated"))
    assert result == run("lookup", request)
    run("verify", "sensitive/clip.npy", error="invalid_id")
    run("--sensitive", error="invalid_arguments")
    request.write_text("sensitive invalid json")
    run("register", "source", request, error="invalid_request")
