"""Host-side, standard-library clients for the isolated Compose project only."""

import hashlib
import json
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen

STAGES = {
    "extraction": {"dataset_version_id": "fixture:raw:1", "extractor": "fixture:hand:1"},
    "preprocessing": {
        "extraction_id": "fixture:points:1",
        "plan": "fixture:deltas:1",
        "split_id": "fixture:split:1",
    },
    "training": {
        "preprocessing_id": "fixture:processed:1",
        "model": "fixture:model:1",
        "split_id": "fixture:split:1",
        "seed": 7,
    },
    "evaluation": {
        "model_id": "fixture:bundle:1",
        "dataset_version_id": "fixture:raw:1",
        "split_id": "fixture:split:1",
        "scope": "validation",
    },
    "export": {"model_id": "fixture:bundle:1", "target": "fixture:report:1"},
}


def exercise(address, compose, env, manifest, expected):
    api = address("api", "8000")
    operator = env["SIGNLAB_JOBS_TOKEN"]
    worker = env["SIGNLAB_TOKEN"]
    reader = env["SIGNLAB_CATALOG_TOKEN"]

    def http(route, token, data=None, key=None, code=200):
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
        if key:
            headers["Idempotency-Key"] = key
        raw = json.dumps(data).encode() if data is not None else None
        try:
            with urlopen(Request(api + route, data=raw, headers=headers), timeout=8) as response:
                assert response.status == code, (route, response.status, code)
                return None if code == 204 else json.load(response)
        except HTTPError as error:
            assert error.code == code, (route, error.code, code, error.read(180))

    def submit(key, stage="preprocessing", code=202, **overrides):
        request = {
            "format": "signlab-job/1",
            "handler": "synthetic",
            "stage": stage,
            "max_attempts": 2,
            "threads": 1,
            "manifest": manifest,
            **STAGES[stage],
            **overrides,
        }
        return http("/jobs", operator, request, key, code)

    def status(job):
        result = http("/jobs/" + job["job_id"], operator)
        assert "token" not in result
        return result

    def cancel(job):
        return http("/jobs/" + job["job_id"] + "/cancel", operator, {})

    def claim(code=200):
        return http("/queue/claim", worker, {}, code=code)

    def exchange(lease, action, code=200, **fields):
        route = "/queue/" + lease["job_id"] + "/" + action
        return http(route, worker, {"token": lease["token"], **fields}, code=code)

    def in_worker(source, payload=None):
        return compose(
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "--entrypoint",
            "python",
            "worker",
            "-c",
            "import os, sys, json, hashlib\nfrom pathlib import Path\n"
            "from signlab_worker import runner\nroot=Path(os.environ['SIGNLAB_RESULTS'])\n"
            + source,
            capture=True,
            data=json.dumps(payload).encode(),
        )

    def receipt(lease):
        return (
            in_worker(
                "job = runner.Claim.model_validate_json(sys.stdin.buffer.read())\n"
                "print(runner.persist(root, runner.stage(job)))",
                lease,
            )
            .decode()
            .strip()
        )

    def check_bytes(digest):
        raw = compose(
            "exec",
            "-T",
            "api",
            "python",
            "-c",
            "import sys; from pathlib import Path; "
            "sys.stdout.buffer.write((Path('/results') / sys.argv[1]).read_bytes())",
            digest,
            capture=True,
        )
        assert hashlib.sha256(raw).hexdigest() == digest
        assert json.loads(raw)["result"] == expected
        artifact = http("/catalog/artifacts/" + digest, reader)
        assert artifact["state"] == "verified" and artifact["sha256"] == digest

    compose("stop", "worker")
    http("/queue/claim", operator, {}, code=401)
    http("/jobs", worker, {}, code=401)
    http("/jobs", reader, {}, code=401)
    for stage, fields in STAGES.items():
        for field in fields:
            submit("invalid", stage, code=422, **{field: None})
    submit("unsupported", handler="ml", code=422)
    claim(204)
    before = submit("before")
    assert cancel(before)["status"] == "cancelled" and cancel(before)["attempts"] == 0
    claim(204)
    after = submit("after")
    active = claim()
    assert cancel(after)["status"] == "cancelled"
    exchange(active, "heartbeat", 409)
    exchange(active, "complete", 409, sha256="0" * 64)
    assert status(after)["output_id"] is None
    print(
        "Operator isolation, all five request contracts and cancellation before/after claim passed."
    )

    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = list(pool.map(lambda _: submit("race", "training"), range(2)))
    job = jobs[0]
    assert jobs[1] == job and job["run_id"] and job["attempts"] == 0
    submit("race", "training", code=409, seed=8)
    # Race independent consumer connections. Process exits abruptly after a truncated
    # write without releasing its lease. Only the parent sees the short-lived ticket.
    crashed = json.loads(
        in_worker("""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
barrier = Barrier(2)
def race(_):
    barrier.wait()
    return runner.post('/queue/claim')
with ThreadPoolExecutor(max_workers=2) as pool:
    claims = [raw for raw in pool.map(race, range(2)) if raw]
assert len(claims) == 1
job = runner.Claim.model_validate_json(claims[0])
data = runner.stage(job)
partial = data[:31]
digest = hashlib.sha256(partial).hexdigest()
with (root/digest).open('xb') as out:
    out.write(partial)
    out.flush()
    os.fsync(out.fileno())
print(json.dumps([job.model_dump(), digest]), flush=True)
os._exit(0)
""")
    )
    old, partial = crashed
    assert old["job_id"] == job["job_id"]
    running = status(job)
    assert running["status"] == "running" and running["attempts"] == 1
    claim(204)
    renewed = exchange(old, "heartbeat")
    assert renewed["lease_until"] > running["lease_until"]
    exchange(old, "complete", 422, sha256=partial)
    exchange(old, "complete", 422, sha256="0" * 64)
    http("/catalog/artifacts/" + partial, reader, code=404)
    assert status(job)["output_id"] is None
    stale = receipt(old)
    compose("restart", "api")
    # PostgreSQL time, no privileged clock edits. A stale completion must fail even
    # before a replacement claim. Check the catalog during the interrupted job.
    time.sleep(16)
    # Docker can reassign the isolated project's random host port on restart.
    api = address("api", "8000")
    assert status(job) == renewed
    assert http("/catalog/runs?limit=1", reader)["items"]
    exchange(old, "complete", 409, sha256=stale)
    winner = claim()
    assert winner["job_id"] == job["job_id"] and winner["token"] != old["token"]
    assert winner["attempt_id"] != old["attempt_id"]
    exchange(old, "heartbeat", 409)
    exchange(old, "fail", 409, reason="transient")
    exchange(old, "complete", 409, sha256=stale)
    exchange(winner, "complete", 422, sha256=stale)
    approved = receipt(winner)
    http("/catalog/artifacts/" + approved, reader, code=404)
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: exchange(winner, "complete", sha256=approved), range(2)))
    success = replies[0]
    assert replies[1] == success == status(job) == cancel(job) == submit("race", "training")
    assert success["status"] == "succeeded" and success["output_id"] == approved
    assert success["attempts"] == 2 and success["event_seq"] == 5
    assert success["run_id"] == job["run_id"]
    exchange(winner, "complete", 409, sha256=stale)
    exchange(old, "complete", 409, sha256=approved)
    http("/catalog/artifacts/" + stale, reader, code=404)
    check_bytes(approved)
    print(
        "Concurrent submits and claims, heartbeat, crash, partial bytes, API restart, expiry, "
        "stale writes and concurrent completion passed. One seed, two attempts, one result."
    )

    exhausted = submit("exhaust")
    for ordinal in (1, 2):
        attempt = claim()
        assert attempt["job_id"] == exhausted["job_id"]
        failed = exchange(attempt, "fail", reason="transient")
        assert failed["attempts"] == ordinal and failed["output_id"] is None
        assert failed["status"] == ("queued" if ordinal == 1 else "failed")
        exchange(attempt, "fail", 409, reason="transient")
    permanent = submit("permanent")
    assert exchange(claim(), "fail", reason="handler_error")["status"] == "failed"
    assert status(permanent)["attempts"] == 1
    claim(204)
    assert status(job) == success
    check_bytes(approved)
    print("Bounded retries, permanent failure and prior verified bytes passed.")

    batch = [
        submit(stage, stage, **({"seed": 8} if stage == "training" else {})) for stage in STAGES
    ]
    assert batch[2]["run_id"] != job["run_id"]
    compose("start", "worker")
    for item in batch:
        for _ in range(45):
            result = status(item)
            if result["status"] == "succeeded":
                break
            time.sleep(0.5)
        assert result["status"] == "succeeded" and result["attempts"] == 1, result
        check_bytes(result["output_id"])
    print("Five consumer stages match the independent CLI. Distinct seeds have distinct run IDs.")
    compose("stop", "worker")
    pending = submit("restart")
    return success, pending


def after_restart(api, compose, env, success, pending):
    headers = {"Authorization": "Bearer " + env["SIGNLAB_JOBS_TOKEN"]}

    def get(job):
        with urlopen(Request(api + "/jobs/" + job["job_id"], headers=headers), timeout=5) as r:
            return json.load(r)

    assert get(success) == success and get(pending) == pending
    compose("up", "-d", "--no-deps", "--wait", "worker")
    for _ in range(30):
        result = get(pending)
        if result["status"] == "succeeded":
            break
        time.sleep(0.5)
    assert result["status"] == "succeeded" and result["attempts"] == 1
    compose(
        "exec",
        "-T",
        "api",
        "python",
        "-c",
        "import hashlib,sys,pathlib; k=sys.argv[1]; "
        "assert hashlib.sha256((pathlib.Path('/results')/k).read_bytes()).hexdigest()==k",
        success["output_id"],
    )
    print("Persisted output and pending job survived full stack restart without resubmission.")
