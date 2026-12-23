"""Run after the #20 restore rehearsal, only inside a fresh check project."""

import hmac
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def exercise(address, compose, env):
    api = address("api", "8000")
    operator = env["SIGNLAB_JOBS_TOKEN"]
    worker = env["SIGNLAB_TOKEN"]

    def http(route, data=None, *, token=operator, code=200, headers=None):
        request = Request(
            api + route,
            None if data is None else json.dumps(data).encode(),
            {
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
                **(headers or {}),
            },
        )
        try:
            with urlopen(request, timeout=8) as response:
                assert response.status == code
                raw = response.read(16385)
                if "/events" in route:
                    assert len(raw) <= 16384 and b'"token"' not in raw
                return json.loads(raw) if raw else None
        except HTTPError as error:
            assert error.code == code, (route, error.code, code)
            assert b"private-path" not in error.read()

    def submit(key):
        return http(
            "/jobs",
            {
                "format": "signlab-job/1",
                "handler": "synthetic",
                "stage": "preprocessing",
                "max_attempts": 2,
                "threads": 1,
                "manifest": {"format": "signlab-synthetic/1", "samples": list(range(64))},
                "extraction_id": "fixture:points:1",
                "plan": "fixture:deltas:1",
                "split_id": "fixture:split:1",
            },
            code=202,
            headers={"Idempotency-Key": key},
        )["job_id"]

    compose("stop", "worker")
    target = submit("retention")
    feed = "/jobs/" + target + "/events"
    for unauthorized in ("", worker, env["SIGNLAB_CATALOG_TOKEN"]):
        http(feed, token=unauthorized, code=401)
        http(feed + "?stream=true", token=unauthorized, code=401)
    http(feed + "?after=-1", code=422)
    http(feed, headers={"Origin": "https://untrusted.invalid"}, code=403)
    http("/monitor/jobs", token="", code=403)
    http("/monitor/jobs", token="", headers={"Sec-Fetch-Site": "same-origin"}, code=401)
    assert http(feed)["events"][0]["kind"] == "submitted"
    lease = http("/queue/claim", {}, token=worker)
    assert lease["job_id"] == target
    progress = "/queue/" + target + "/progress"
    payload = {"token": lease["token"], "format": "signlab-progress/1", "total": 63, "completed": 1}
    for bad in (
        {"detail": "private-path"},
        {"total": 50},
        {"completed": 64},
        {"format": "unknown"},
    ):
        http(progress, {**payload, **bad}, token=worker, code=409 if "total" in bad else 422)
    http(progress, {**payload, "detail": "x" * 4097}, token=worker, code=413)
    started = time.monotonic()
    for n in range(1, 64):
        payload["completed"] = n
        current = http(progress, payload, token=worker)
    assert current == http(progress, payload, token=worker)
    http(progress, {**payload, "completed": 1}, token=worker, code=409)
    snapshot = http(feed)
    assert snapshot["job"]["status"] == "running" and snapshot["job"]["output_id"] is None
    assert snapshot["trimmed_through"] == 49
    assert [e["seq"] for e in snapshot["events"]] == [1, 2, *range(50, 66)]
    assert http(feed + "?after=1") == snapshot == http(feed + "?after=999")
    assert http(feed + "?after=65")["events"] == []
    assert len(http(feed + "?after=49")["events"]) == 16
    assert (
        http(feed + "?after=63", headers={"Last-Event-ID": "64"})["events"]
        == snapshot["events"][-1:]
    )
    print(
        f"63 progress writes in {time.monotonic() - started:.2f}s. Retained 16 plus lifecycle. "
        "Missing, duplicate, expired and future cursors, payload limits and authorization passed."
    )

    # Independent process with its own event loop and PostgreSQL connections.
    compose(
        "exec",
        "-d",
        "-T",
        "api",
        "uvicorn",
        "signlab_api.app:create_app",
        "--factory",
        "--port",
        "8001",
        "--no-access-log",
    )

    def observer():
        return json.loads(
            compose(
                "exec",
                "-T",
                "api",
                "python",
                "-c",
                """
import os,sys,time
from urllib.request import Request,urlopen
from urllib.error import URLError
req=Request('http://127.0.0.1:8001'+sys.argv[1],
            headers={'Authorization':'Bearer '+os.environ['SIGNLAB_JOBS_TOKEN']})
for _ in range(30):
    try:
        with urlopen(req, timeout=3) as reply:
            print(reply.read().decode())
        break
    except URLError:
        time.sleep(.2)
else:
    sys.exit("observer unavailable")
""",
                feed,
                capture=True,
            )
        )

    assert observer() == snapshot
    http("/jobs/" + target + "/cancel", {})
    http(progress, payload, token=worker, code=409)
    assert observer() == http(feed)
    assert http(feed)["events"][-1]["kind"] == "cancelled"

    # The original crash test used a real consumer process and PostgreSQL lease expiry.
    # Also observe an abandoned live attempt with partial progress across two APIs.
    target = submit("interrupted")
    feed = "/jobs/" + target + "/events"
    old = http("/queue/claim", {}, token=worker)
    payload.update(token=old["token"], completed=19)
    progress = "/queue/" + target + "/progress"
    http(progress, payload, token=worker)
    assert observer() == http(feed)
    time.sleep(16)
    assert http(feed)["job"]["lease_expired"]
    http(progress, payload, token=worker, code=409)
    compose("start", "worker")
    for _ in range(45):
        final = http(feed)
        if final["job"]["status"] == "succeeded":
            break
        time.sleep(0.5)
    assert final == observer()
    assert final["job"]["attempts"] == 2 and final["job"]["output_id"]
    assert [e["kind"] for e in final["events"] if e["kind"] != "progress"] == [
        "submitted",
        "claimed",
        "expired",
        "claimed",
        "succeeded",
    ]
    http(progress, payload, token=worker, code=409)
    assert http(feed) == final
    print(
        "Two independent API processes agreed during execution, cancellation, expiry and recovery. "
        "Stale progress rejected before and after retry. One verified winner."
    )

    if os.environ.get("GITHUB_ACTIONS") == "true" or os.environ.get("SIGNLAB_BROWSER_CHECK") == "1":
        check_browser(address("studio", "80"), compose, operator)


def check_browser(studio, compose, operator):
    # Isolate browser dependencies from the checkout, service images and credential profile.
    src = Path(__file__).resolve().parents[1] / "apps/studio"
    with tempfile.TemporaryDirectory() as scratch:
        for name in (
            "package.json",
            "package-lock.json",
            "browser/monitor.mjs",
            "browser/intake.mjs",
            "browser/prepare.mjs",
            "browser/model.mjs",
            "browser/train.mjs",
            "browser/evaluate.mjs",
        ):
            shutil.copy(src / name, scratch)
        subprocess.run(
            [shutil.which("npm") or "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
            cwd=scratch,
            check=True,
        )
        chrome = shutil.which("google-chrome")
        if not chrome:
            subprocess.run(
                ["node", "node_modules/playwright/cli.js", "install", "--only-shell", "chromium"],
                cwd=scratch,
                check=True,
            )
        end = str(int(time.time()) + 300)
        pair = end + "." + hmac.digest(operator.encode(), f"pair/{end}".encode(), "sha256").hex()
        with subprocess.Popen(
            ["node", "monitor.mjs", studio, chrome or ""],
            cwd=scratch,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        ) as browser:
            browser.stdin.write(pair + "\n")
            browser.stdin.close()
            restarted = False
            for line in browser.stdout:
                if line.strip() == "RESTART":
                    compose("restart", "--timeout", "1", "api")
                    restarted = True
                else:
                    print(line.rstrip(), flush=True)
            assert browser.wait(timeout=8) == 0 and restarted, "Browser verification failed"

        # Only a new synthetic check project has this entry point. The normal project
        # never downloads tasks or imports fixtures as a side effect of startup.
        for action in ("fixtures", "fixtures", "tasks"):
            compose("exec", "-T", "worker", "python", "-m", "signlab_worker.intake", action)
        end = str(int(time.time()) + 300)
        pair = end + "." + hmac.digest(operator.encode(), f"pair/{end}".encode(), "sha256").hex()
        # A single fault-injected consumer replaces the normal worker for the first raw job.
        # Its only fault is a read error on clip 3. All processing and writes are real.
        compose("stop", "worker")
        with subprocess.Popen(
            ["node", "intake.mjs", studio, chrome or ""],
            cwd=scratch,
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as browser:
            browser.stdin.write(pair + "\n")
            browser.stdin.close()
            for line in browser.stdout:
                if line.strip() == "CHECK_FAILURE":
                    compose(
                        "run",
                        "--rm",
                        "--no-deps",
                        "-T",
                        "--entrypoint",
                        "python",
                        "worker",
                        "-",
                        data=(Path(__file__).parent / "catalog_unavailable.py").read_bytes(),
                    )
                    compose("start", "worker")
                else:
                    print(line.rstrip(), flush=True)
            assert browser.wait(timeout=8) == 0, "Intake rehearsal failed"
        compose(
            "exec",
            "-T",
            "postgres",
            "psql",
            "-U",
            "signlab",
            "-v",
            "ON_ERROR_STOP=1",
            data=(Path(__file__).parent / "catalog_intake.sql").read_bytes(),
        )

        check_prepare(studio, compose, operator, scratch, chrome)
        import runpy
        runpy.run_path(str(Path(__file__).parent/"catalog_train.py"))["check"](
            studio, compose, operator, scratch, chrome
        )


def check_prepare(studio, compose, operator, scratch, chrome):
    from concurrent.futures import ThreadPoolExecutor

    compose(
        "exec",
        "-T",
        "worker",
        "python",
        "-m",
        "signlab_worker.intake",
        "prepare-fixtures",
    )
    compose("stop", "worker")
    end = str(int(time.time()) + 300)
    pair = (
        end
        + "."
        + hmac.digest(operator.encode(), f"pair/{end}".encode(), "sha256").hex()
    )
    with (
        ThreadPoolExecutor(max_workers=1) as pool,
        subprocess.Popen(
            ["node", "prepare.mjs", studio, chrome or ""],
            cwd=scratch,
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as browser,
    ):
        browser.stdin.write(pair + "\n")
        browser.stdin.close()
        run = None
        restarted = False
        for line in browser.stdout:
            action = line.strip()
            if action in {"ONE", "PAUSE", "CANCEL", "FAIL", "RESUME"}:
                if run:
                    run.result(timeout=40)
                if action == "RESUME":
                    compose("start", "worker")
                    continue
                script = (
                    b"from signlab_worker.runner import consume_once; consume_once()"
                    if action == "ONE"
                    else (
                        Path(__file__).parent / "catalog_prepare_consumer.py"
                    ).read_bytes()
                )
                run = pool.submit(
                    compose,
                    "run",
                    "--rm",
                    "--no-deps",
                    "-T",
                    "-e",
                    "CHECK_MODE=" + action,
                    "--entrypoint",
                    "python",
                    "worker",
                    "-",
                    data=script,
                )
            elif action == "RESTART":
                compose("restart", "--timeout", "1", "api")
                restarted = True
            else:
                print(line.rstrip(), flush=True)
        if run:
            run.result(timeout=40)
        assert browser.wait(timeout=8) == 0 and restarted, "Prepare rehearsal failed"
    compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "signlab",
        "-v",
        "ON_ERROR_STOP=1",
        data=(Path(__file__).parent / "catalog_prepare.sql").read_bytes(),
    )

    # Test-only bridge. The worker receives sanitized settings over stdin, never DB access.
    rows = compose(
        "exec", "-T", "postgres", "psql", "-U", "signlab", "-v", "ON_ERROR_STOP=1",
        "-Atc", "SELECT jsonb_object_agg(c.sha256,c.settings) FROM model_configuration c "
        "WHERE EXISTS (SELECT FROM studio_model_version m WHERE m.configuration_id=c.id)",
        capture=True,
    )
    compose(
        "exec", "-T", "worker", "python", "-c",
        (Path(__file__).parent / "catalog_model.py").read_text(encoding="utf-8"),
        data=rows,
    )
