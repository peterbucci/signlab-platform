"""Control timing and simulate an interrupted write only in the isolated rehearsal."""

import os
import time
from unittest.mock import patch
from urllib.error import HTTPError

from signlab_worker import prepare
from signlab_worker.runner import consume_once

execute = prepare.execute


def observed(job, recipe, report):
    def forward(done, total):
        report(done, total)
        if done == 2:
            if os.environ["CHECK_MODE"] == "FAIL":
                raise OSError("injected write interruption")
            time.sleep(8)

    return execute(job, recipe, forward)


with patch.object(prepare, "execute", observed):
    try:
        consume_once()
    except HTTPError as error:
        if error.code != 409 or os.environ["CHECK_MODE"] != "CANCEL":
            raise
