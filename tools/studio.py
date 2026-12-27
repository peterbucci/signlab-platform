"""Launch the persistent development stack or check an isolated Compose project."""

import argparse
import hmac
import json
import os
import runpy
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "packages/contracts/synthetic/manifest.json"
PROFILE = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share")) / "SignLab"
SECRET_NAMES = ("SIGNLAB_DB_PASSWORD", "SIGNLAB_READER_PASSWORD", "SIGNLAB_CATALOG_TOKEN")


def credentials(path: Path, project: str) -> dict[str, str]:
    """Never silently rotate credentials under an existing database."""
    if path.is_symlink() or path.resolve().is_relative_to(ROOT):
        raise SystemExit("Credentials must live outside the checkout")
    if not path.exists():
        volumes = subprocess.check_output(["docker", "volume", "ls", "--format", "{{.Name}}"])
        if f"{project}_catalog-data" in volumes.decode().splitlines():
            raise SystemExit(
                "Catalog volume exists. Restore its matching credentials before startup."
            )
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as output:
            json.dump({name: secrets.token_urlsafe() for name in SECRET_NAMES}, output)
    if os.name != "nt" and path.stat().st_mode & 0o077:
        raise SystemExit("Restrict the Studio credentials file to its owner")
    values = json.loads(path.read_bytes())
    if set(values) != set(SECRET_NAMES) or not all(
        isinstance(value, str) and len(value) >= 32 for value in values.values()
    ):
        raise SystemExit("Restore the original Studio credentials file")
    return {key: str(values[key]) for key in SECRET_NAMES}


def job_secrets(owner: str) -> dict[str, str]:
    """Stable, separate keys without rotating or rewriting an existing #19 profile."""
    return {
        name: hmac.digest(owner.encode(), ("signlab/v1/" + name).encode(), "sha256").hex()
        for name in ("SIGNLAB_DISPATCH_PASSWORD", "SIGNLAB_JOBS_TOKEN")
    }


def catalog_check(api: str, token: str, worker_token: str, count: int = 464) -> None:
    headers = {"Authorization": "Bearer " + token}

    def get(route: str):
        with urlopen(Request(api + "/catalog/" + route, headers=headers), timeout=5) as response:
            return json.load(response)

    try:
        with urlopen(
            Request(api + "/catalog/runs", headers={"Authorization": "Bearer " + worker_token}),
            timeout=5,
        ):
            raise RuntimeError("Worker token accepted by catalog")
    except HTTPError as error:
        if error.code != 401:
            raise
    ids = []
    cursor = ""
    while True:
        page = get("runs?limit=100" + cursor)
        ids.extend(row["id"] for row in page["items"])
        if not page["next_cursor"]:
            break
        if len(ids) >= count:
            raise RuntimeError("Unexpected catalog size or repeated cursor")
        cursor = "&after=" + page["next_cursor"]
    if len(ids) != count or ids != sorted(set(ids)):
        raise RuntimeError("Pagination mismatch")
    failed = get("runs?status=failed")["items"]
    match = get("runs?model=causal_gru&q=run-000354")["items"]
    if (
        len(failed) != 6
        or len(match) != 1
        or get("runs/" + match[0]["id"])["record_id"] != "run-000354"
    ):
        raise RuntimeError("Catalog filters or details failed")
    if len(get("reports")["items"]) != 3:
        raise RuntimeError("Missing reviewed reports")
    if count >= 465:
        dataset = get("datasets")["items"][0]
        assert get("datasets/" + dataset["preprocessing_id"]) == dataset
        assert get("artifacts/" + dataset["output_id"])["state"] == "verified"
    print(
        f"Catalog authorization, {count} distinct IDs, filters, report and detail queries passed."
    )


def exercise(api: str, studio: str) -> None:
    with urlopen(studio, timeout=5) as response:
        if b"SignLab Studio" not in response.read():
            raise RuntimeError("Studio is unavailable")
    with urlopen(api + "/health", timeout=5) as response:
        if json.load(response) != {"api": "ok", "postgres": "ok"}:
            raise RuntimeError("Database probe failed")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=["up", "down", "check", "index", "pair", "fixtures", "intake", "tasks", "prepare-fixtures"],
        nargs="?",
        default="up",
    )
    parser.add_argument("version", nargs="?")
    args = parser.parse_args()
    action = args.action
    if (action == "index") != bool(args.version):
        parser.error("Only index requires a version")
    testing = action == "check"
    token = secrets.token_urlsafe()
    project = "signlab-check-" + secrets.token_hex(5) if testing else "signlab-studio-dev"
    with tempfile.TemporaryDirectory() as scratch:
        state = Path(scratch) if testing else PROFILE
        launch(action, args.version, project, state / "studio-dev.json", token)


def launch(action: str, version: str | None, project: str, path: Path, token: str) -> None:
    testing = action == "check"
    env = dict(
        os.environ,
        COMPOSE_DISABLE_ENV_FILE="1",
        SIGNLAB_TOKEN=token,
        SIGNLAB_API_PORT="0" if testing else "8000",
        SIGNLAB_STUDIO_PORT="0" if testing else "5180",
    )

    env.update(
        credentials(path, project) if action != "down" else dict.fromkeys(SECRET_NAMES, "unused")
    )

    env.update(job_secrets(env["SIGNLAB_DB_PASSWORD"]))

    files = ["-f", "compose.yaml"]
    if not testing and os.environ.get("SIGNLAB_INBOX"):
        root = Path(os.environ["SIGNLAB_INBOX"]).resolve(strict=True)
        if (
            not root.is_dir()
            or root.parent == root
            or root == Path.home()
            or root.is_relative_to(ROOT)
            or ROOT.is_relative_to(root)
            or not (root / "review.json").is_file()
        ):
            raise SystemExit("Select a dedicated, reviewed inbox outside the repository")
        env["SIGNLAB_INBOX"] = str(root)
        files.extend(["-f", "compose.intake.yaml"])

    def compose(*args: str, capture: bool = False, data: bytes | None = None) -> bytes:
        result = subprocess.run(
            ["docker", "compose", *files, "-p", project, *args],
            cwd=ROOT,
            env=env,
            check=True,
            input=data,
            stdout=subprocess.PIPE if capture else None,
        )
        return result.stdout or b""

    def address(service: str, port: str) -> str:
        return "http://" + compose("port", service, port, capture=True).decode().strip()

    if action == "down":
        compose("down")
        return
    if action in ("fixtures", "intake", "tasks", "prepare-fixtures"):
        if action == "intake" and not os.environ.get("SIGNLAB_INBOX"):
            raise SystemExit("Start the stack with an explicit SIGNLAB_INBOX first")
        compose("exec", "-T", "worker", "python", "-m", "signlab_worker.intake", action)
        return
    if action == "pair":
        if not sys.stdout.isatty():
            raise SystemExit("Display a pairing code only in an interactive terminal")
        end = str(int(time.time()) + 300)
        key = env["SIGNLAB_JOBS_TOKEN"].encode()
        proof = hmac.digest(key, f"pair/{end}".encode(), "sha256").hex()
        print("Paste in Studio > Jobs & lineage within five minutes. Keep this code private.")
        print(f"{end}.{proof}")
        return
    if action == "index":
        if not version or not os.environ.get("SIGNLAB_STORE") or sys.version_info < (3, 12):
            raise SystemExit("Index needs Python 3.12+ and an approved SIGNLAB_STORE directory")
        sys.path.insert(0, str(ROOT / "packages/storage/src"))
        from signlab_storage import LocalStore, StorageError
        from signlab_storage.indexing import inspect_version

        try:
            evidence = inspect_version(LocalStore(Path(os.environ["SIGNLAB_STORE"])), version)
        except StorageError as error:
            raise SystemExit(error.code) from None
        compose(
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "migrate",
            "python",
            "-m",
            "tools.catalog",
            "index",
            data=json.dumps(evidence).encode(),
        )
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
            exercise(api, studio)
            catalog_check(api, env["SIGNLAB_CATALOG_TOKEN"], token)
            compose("exec", "-T", "postgres", "createdb", "-U", "signlab", "catalog_upgrade")
            compose(
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "-e",
                "SIGNLAB_CATALOG_CHECK=synthetic",
                "migrate",
                "python",
                "-",
                data=(ROOT / "tests/catalog_integration.py").read_bytes(),
            )
            catalog_check(api, env["SIGNLAB_CATALOG_TOKEN"], token, 465)
            jobs = runpy.run_path(str(ROOT / "tests/catalog_jobs.py"))
            success, pending = jobs["exercise"](
                address, compose, env, json.loads(MANIFEST.read_bytes()), json.loads(expected)
            )
            dump = compose(
                "exec", "-T", "postgres", "pg_dump", "-U", "signlab", "-Fc", "signlab", capture=True
            )
            compose("down")
            env.update(credentials(path, project))
            compose("up", "--wait", "--wait-timeout", "120", "api", "studio")
            compose("exec", "-T", "postgres", "createdb", "-U", "signlab", "catalog_restore")
            compose(
                "exec",
                "-T",
                "postgres",
                "pg_restore",
                "-U",
                "signlab",
                "--exit-on-error",
                "-d",
                "catalog_restore",
                data=dump,
            )
            compose(
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "-e",
                "SIGNLAB_CATALOG_CHECK=synthetic",
                "migrate",
                "python",
                "-",
                data=(ROOT / "tests/catalog_restore.py").read_bytes(),
            )
            api = address("api", "8000")
            catalog_check(api, env["SIGNLAB_CATALOG_TOKEN"], token, 467)
            jobs["after_restart"](api, compose, env, success, pending)
            print("Named volume restart and fresh database restore passed.")
            monitor = runpy.run_path(str(ROOT / "tests/catalog_monitor.py"))
            monitor["exercise"](address, compose, env)
        else:
            print(f"Studio {studio}    API readiness {api}/health")
    finally:
        if testing and project.startswith("signlab-check-"):
            compose("down", "--volumes")


if __name__ == "__main__":
    main()
