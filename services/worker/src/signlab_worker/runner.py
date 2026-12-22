"""Execute a single file or consume the development API's one-slot queue."""

import argparse
import os
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

from pydantic import ValidationError
from signlab_contracts.synthetic import Assignment, SyntheticInput

from signlab_worker.synthetic import preprocess


def run_file(path: Path) -> int:
    try:
        with path.open("rb") as source:
            raw = source.read(4097)
        if len(raw) > 4096:
            raise ValueError
        manifest = SyntheticInput.model_validate_json(raw)
    except (OSError, ValueError):
        print('{"error":"invalid_manifest"}', file=sys.stderr)
        return 2
    print(preprocess(manifest).model_dump_json())
    return 0


def post(route: str, data: bytes = b"") -> bytes:
    request = Request(
        os.environ["SIGNLAB_API"] + route,
        data=data,
        headers={
            "Authorization": "Bearer " + os.environ["SIGNLAB_TOKEN"],
            "Content-Type": "application/json",
        },
    )
    with urlopen(request, timeout=4) as response:
        return bytes(response.read(4097))


def consume_once() -> None:
    raw = post("/queue/claim")
    if raw:
        job = Assignment.model_validate_json(raw)
        result = preprocess(job.manifest)
        post(f"/queue/{job.run_id}/complete", result.model_dump_json().encode())


def consume() -> None:
    # A lost response can strand the slot. Recovery belongs to the durable queue in #20.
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
