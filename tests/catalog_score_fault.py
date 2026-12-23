"""Interrupt real inference at a durable progress event. Only the isolated CI runner uses this."""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError

from signlab_contracts.evaluation import ScoreClaim
from signlab_contracts.jobs import Failure, Ticket
from signlab_worker.training import evaluate

post = evaluate.post
job = ScoreClaim.model_validate_json(post("/queue/claim-fit"))
route = f"/queue/{job.job_id}/"
ticket = Ticket(token=job.token).model_dump_json().encode()
mode = os.environ["TRAIN_TEST"]


def intercept(url, data=b"", **kwargs):
    response = post(url, data, **kwargs)
    if url == route + "progress":
        if mode == "CRASH":
            time.sleep(7)
            os._exit(0)
        if mode == "CANCEL":
            time.sleep(10)
            try:
                post(route + "heartbeat", ticket)
            except HTTPError as error:
                assert error.code == 409
                os._exit(0)
            raise AssertionError("Cancelled lease remained active")
        if mode == "SCORE_ERROR":
            post(
                route + "fail",
                Failure(token=job.token, reason="handler_error")
                .model_dump_json()
                .encode(),
            )
            os._exit(0)
    return response


evaluate.post = intercept
with ThreadPoolExecutor(max_workers=1) as pool:
    task = pool.submit(evaluate.perform_score, job)
    while not task.done():
        time.sleep(2)
        if not task.done():
            try:
                post(route + "heartbeat", ticket)
            except HTTPError as error:
                if error.code != 409 or mode != "CANCEL":
                    raise
    task.result()
    raise AssertionError("Fault injection did not execute")
