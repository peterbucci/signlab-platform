"""One-shot consumer faults exclusively for the isolated Compose project."""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory

from signlab_contracts.jobs import Failure, Ticket
from signlab_contracts.training import FitClaim, Update
from signlab_storage import StorageError
from signlab_worker.training import managed

mode = os.environ["TRAIN_TEST"]
post = managed.post
job = FitClaim.model_validate_json(post("/queue/claim-fit"))
route = f"/queue/{job.job_id}/"
ticket = Ticket(token=job.token).model_dump_json().encode()


def intercept(url, data=b"", **kwargs):
    response = post(url, data, **kwargs)
    if url == route + "epoch" and Update.model_validate_json(data).metrics.epoch == 4:
        if mode == "CRASH":
            # Leave the committed epochs in PostgreSQL, without any terminal response.
            time.sleep(8)
            os._exit(0)
        if mode == "CANCEL":
            time.sleep(12)
            try:
                post(route + "heartbeat", ticket)
            except managed.HTTPError as error:
                assert error.code == 409
                os._exit(0)
            raise AssertionError("Cancelled lease was still active")
    return response


managed.post = intercept
if mode == "MISSING":
    # An empty result mount must fail closed. Leave the real fixture volume untouched.
    with TemporaryDirectory() as root:
        os.environ["SIGNLAB_RESULTS"] = root
        try:
            managed.perform(job)
        except (StorageError, OSError, ValueError):
            post(
                route + "fail",
                Failure(token=job.token, reason="handler_error")
                .model_dump_json()
                .encode(),
            )
        else:
            raise AssertionError("Accepted missing input")
else:
    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(managed.perform, job)
        while not task.done():
            time.sleep(2)
            if not task.done():
                try:
                    post(route + "heartbeat", ticket)
                except managed.HTTPError as error:
                    if mode != "CANCEL" or error.code != 409:
                        raise
        task.result()
        raise AssertionError("Did not reach the requested fault")
