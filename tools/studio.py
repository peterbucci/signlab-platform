"""Launch or verify the disposable development stack with Docker Compose v2."""

import argparse
import json
import os
import secrets
import subprocess
import time
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "packages/contracts/synthetic/manifest.json"


def exercise(api: str, studio: str, token: str, expected: bytes) -> None:
    with urlopen(studio, timeout=5) as response:
        if b"SignLab Studio" not in response.read():
            raise RuntimeError("Studio is unavailable")
    with urlopen(api + "/health", timeout=5) as response:
        if json.load(response) != {"api": "ok", "postgres": "ok"}:
            raise RuntimeError("Database probe failed")
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    request = Request(api + "/runs", data=MANIFEST.read_bytes(), headers=headers)
    with urlopen(request, timeout=5) as response:
        run_id = json.load(response)["run_id"]
    for _ in range(30):
        with urlopen(Request(api + "/runs", headers=headers), timeout=5) as response:
            runs = json.load(response)
        if runs and runs[0]["run_id"] == run_id and runs[0]["status"] == "succeeded":
            if runs[0]["result"] != json.loads(expected):
                raise RuntimeError("CLI and queue results differ")
            print("Studio, PostgreSQL, API and worker passed. CLI and queued results match.")
            return
        time.sleep(0.5)
    raise RuntimeError("Worker did not complete the synthetic task")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["up", "down", "check"], nargs="?", default="up")
    action = parser.parse_args().action
    testing = action == "check"
    token = secrets.token_urlsafe()
    project = "signlab-check-" + secrets.token_hex(5) if testing else "signlab-studio-dev"
    env = dict(
        os.environ,
        COMPOSE_DISABLE_ENV_FILE="1",
        SIGNLAB_TOKEN=token,
        SIGNLAB_DB_PASSWORD=secrets.token_urlsafe(),
        SIGNLAB_API_PORT="0" if testing else "8000",
        SIGNLAB_STUDIO_PORT="0" if testing else "5180",
    )

    def compose(*args: str, capture: bool = False) -> bytes:
        result = subprocess.run(
            ["docker", "compose", "-f", "compose.yaml", "-p", project, *args],
            cwd=ROOT,
            env=env,
            check=True,
            stdout=subprocess.PIPE if capture else None,
        )
        return result.stdout or b""

    def address(service: str, port: str) -> str:
        return "http://" + compose("port", service, port, capture=True).decode().strip()

    if action == "down":
        compose("down")
        return
    try:
        if testing:
            compose("build", "worker")
            expected = compose(
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "worker",
                "--manifest",
                "manifest.json",
                capture=True,
            )
            if json.loads(expected) != {"format": "signlab-deltas/1", "deltas": [6, -4, 0, 1]}:
                raise RuntimeError("Unexpected standalone result")
        compose("up", "--build", "--wait", "--wait-timeout", "120")
        api, studio = address("api", "8000"), address("studio", "80")
        if testing:
            compose(
                "exec",
                "-T",
                "api",
                "python",
                "-c",
                "from importlib.util import find_spec; "
                "assert not any(map(find_spec, ('keras','tensorflow','mediapipe','signlab_worker')))",
            )
            exercise(api, studio, token, expected)
        else:
            print(f"Studio {studio}    API readiness {api}/health")
    finally:
        if testing:
            compose("down")


if __name__ == "__main__":
    main()
