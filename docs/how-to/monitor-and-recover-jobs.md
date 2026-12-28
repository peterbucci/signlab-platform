# Monitor and recover jobs

Follow work on the [private stack](run-the-private-stack.md) under **Jobs & lineage** in Studio. For limits
and event formats, see [Jobs and events](../reference/jobs.md).

## Try a synthetic check

```powershell
python tools/studio.py
python tools/studio.py pair
```

1. Open [Jobs & lineage](http://127.0.0.1:5180/#jobs) and paste the five-minute pairing code. The session
   lasts 12 hours. Keep using the same address.
2. Choose **Run synthetic check** once. It takes about 30 seconds and uses no camera or dataset.
3. Refresh while it runs. The same job stays selected. **All events** shows more progress, and **Lineage &
   identifiers** shows the experiment, job and verified output.
4. Go offline in the browser for a few seconds, then reconnect. The counter catches up. **Polling** appears
   if live updates are unavailable.
5. Close the tab and return through the same link to see the final result.

To stop a job, choose **Cancel job** and **Confirm cancellation**. A canceled job publishes nothing. If the
reply to a submission is lost, choose **Check submission** rather than starting again. Pair again when the
session expires.

## Recover a training job

- Cancel an active job in its details. Sibling seeds stay queued.
- Temporary failures restart from the beginning with the same seed and run ID. Repeating a run yourself
  after a cancellation or final failure gets a new run ID.
- If an input check failed, look at the Prepare job and private storage before you retry. Never replace a
  missing source with a regenerated sample.

## Submit a job from Python

Run this from the repository root with the stack running. Repeating it returns the same job. Use a new key
for a new run. Keep credentials out of logs, browser code, shell history and Git.

```python
import json
from urllib.request import Request, urlopen
from tools.studio import PROFILE, credentials, job_secrets

profile = credentials(PROFILE / "studio-dev.json", "signlab-studio-dev")
token = job_secrets(profile["SIGNLAB_DB_PASSWORD"])["SIGNLAB_JOBS_TOKEN"]
headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
           "Idempotency-Key": "example-preparation-1"}
task = {
    "format": "signlab-job/1", "handler": "synthetic", "stage": "preprocessing",
    "manifest": {"format": "signlab-synthetic/1", "samples": [0, 6, 2, 2, 3]},
    "extraction_id": "fixture:points:1", "plan": "fixture:deltas:1",
    "split_id": "fixture:split:1", "threads": 1, "max_attempts": 2,
}
url = "http://127.0.0.1:8000/jobs"
with urlopen(Request(url, json.dumps(task).encode(), headers), timeout=8) as reply:
    job_id = json.load(reply)["job_id"]
with urlopen(Request(url + "/" + job_id, headers=headers), timeout=8) as reply:
    print(json.load(reply))
```

Use the returned ID to poll. To cancel, send an empty POST to the job URL with `/cancel` added.
