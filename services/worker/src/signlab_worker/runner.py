"""Execute a single file or consume one leased request at a time."""

import argparse
import hashlib
import os
import sys
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from pydantic import RootModel, ValidationError
from signlab_contracts.intake import FailedClips, IntakeClaim
from signlab_contracts.jobs import (
    Claim,
    Completion,
    Failure,
    JobRequest,
    Preparation,
    Progress,
    Receipt,
    Ticket,
    fingerprint,
)
from signlab_contracts.prepare import PrepareClaim, Recipe
from signlab_contracts.synthetic import SyntheticInput

from signlab_worker.synthetic import preprocess


def run_file(path: Path) -> int:
    try:
        with path.open("rb") as source:
            raw = source.read(4097)
        if len(raw) > 4096:
            raise ValueError
        try:
            manifest = SyntheticInput.model_validate_json(raw)
        except ValidationError:
            manifest = JobRequest.model_validate_json(raw).root.manifest
    except (OSError, ValueError):
        print('{"error":"invalid_manifest"}', file=sys.stderr)
        return 2
    print(preprocess(manifest).model_dump_json())
    return 0


def post(route: str, data: bytes = b"", *, limit: int = 4096) -> bytes:
    request = Request(
        os.environ["SIGNLAB_API"] + route,
        data=data,
        headers={
            "Authorization": "Bearer " + os.environ["SIGNLAB_TOKEN"],
            "Content-Type": "application/json",
        },
    )
    with urlopen(request, timeout=4) as response:
        return bytes(response.read(limit + 1))


def stage(job: Claim, report: Callable[[int, int], None] | None = None) -> bytes:
    # Every v1 stage explicitly selects the same bounded #18 smoke handler.
    receipt = Receipt(
        format="signlab-receipt/1",
        job_id=job.job_id,
        attempt_id=job.attempt_id,
        request_sha256=fingerprint(job.request),
        result=preprocess(job.request.manifest, report),
    )
    return receipt.model_dump_json().encode()


def persist(root: Path, data: bytes, *, limit: int = 4096) -> str:
    """Publish immutable bytes without replacing any existing result."""
    if not 0 < len(data) <= limit:
        raise ValueError
    digest = hashlib.sha256(data).hexdigest()
    final = root / digest
    with NamedTemporaryFile(dir=root, suffix=".partial", delete=False) as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    temp = Path(out.name)
    try:
        try:
            if os.name == "nt":
                # On Windows rename fails when the destination exists.
                os.rename(temp, final)
            else:
                os.link(temp, final)
        except FileExistsError:
            if final.is_symlink() or not final.is_file():
                raise ValueError
        with final.open("rb") as source:
            if source.read(len(data) + 1) != data:
                raise ValueError
        if os.name == "posix":
            directory = os.open(root, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        temp.unlink(missing_ok=True)
    return digest


class Assignment(RootModel[Claim | IntakeClaim | PrepareClaim]):
    pass


def consume_once() -> None:
    raw = post("/queue/claim")
    if not raw:
        return
    job = Assignment.model_validate_json(raw).root
    route = f"/queue/{job.job_id}/"
    ticket = Ticket(token=job.token).model_dump_json().encode()

    def fail(reason: Failure) -> None:
        post(route + "fail", reason.model_dump_json().encode())

    pace = job.request.pace_ms if isinstance(job.request, Preparation) else 0
    last_sent = 0.0

    def report(done: int, total: int) -> None:
        nonlocal last_sent
        if pace:
            time.sleep(pace / 1000)
        if isinstance(job, Claim) and done < total and time.monotonic() - last_sent < 0.5:
            return
        last_sent = time.monotonic()
        update = Progress(format="signlab-progress/1", token=job.token, completed=done, total=total)
        try:
            post(route + "progress", update.model_dump_json().encode())
        except HTTPError as error:
            if error.code < 500:
                raise
        except OSError:
            # A later cumulative update supersedes this one after an outage.
            return

    with ThreadPoolExecutor(max_workers=1) as pool:

        def compute() -> bytes | FailedClips:
            if isinstance(job, PrepareClaim):
                from .prepare import execute

                recipe = Recipe.model_validate_json(post(route + "recipe", ticket, limit=131072))
                return execute(job, recipe, report)
            if isinstance(job, IntakeClaim):
                from .extract_job import extract

                return extract(job, report)
            return stage(job, report)

        future = pool.submit(compute)
        while not future.done():
            # A denied renewal aborts before publication. A lost response expires safely.
            if wait([future], timeout=4).not_done:
                try:
                    post(route + "heartbeat", ticket)
                except HTTPError as error:
                    if error.code < 500:
                        raise
                except OSError:
                    continue
                else:
                    if heartbeat := os.environ.get("SIGNLAB_HEARTBEAT"):
                        Path(heartbeat).touch()
        if future.exception() is not None:
            fail(Failure(token=job.token, reason="handler_error"))
            return
        data = future.result()
        if isinstance(data, FailedClips):
            post(route + "failed-clips", data.model_dump_json().encode())
            return
    post(route + "heartbeat", ticket)
    try:
        digest = persist(
            Path(os.environ["SIGNLAB_RESULTS"]),
            data,
            limit=1048576
            if isinstance(job, PrepareClaim)
            else 131072
            if isinstance(job, IntakeClaim)
            else 4096,
        )
    except OSError:
        fail(Failure(token=job.token, reason="transient"))
        return
    except ValueError:
        fail(Failure(token=job.token, reason="invalid_output"))
        return
    proof = Completion(token=job.token, sha256=digest).model_dump_json().encode()
    try:
        post(
            route
            + (
                "features"
                if isinstance(job, PrepareClaim)
                else "publish"
                if isinstance(job, IntakeClaim)
                else "complete"
            ),
            proof,
        )
    except HTTPError as error:
        if error.code != 422:
            raise
        fail(Failure(token=job.token, reason="invalid_output"))


def consume() -> None:
    while True:
        try:
            consume_once()
        except (OSError, ValidationError):
            print("queue_exchange_failed", file=sys.stderr, flush=True)
        else:
            if heartbeat := os.environ.get("SIGNLAB_HEARTBEAT"):
                Path(heartbeat).touch()
        time.sleep(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--manifest", type=Path)
    mode.add_argument("--consume", action="store_true")
    args = parser.parse_args()
    if args.consume:
        consume()
    else:
        sys.exit(run_file(args.manifest))
