# Monitor and recover jobs

Use **Jobs & lineage** in Studio to follow work on the private stack. For the protocol, limits and
event format, see [Jobs and events](../reference/jobs.md).

## Try a synthetic check

Use the [private stack](run-the-private-stack.md) from the repository root with Linux containers.
The standalone Vite server supports plans and results without the monitoring proxy.

```powershell
python tools/studio.py
python tools/studio.py pair
```

1. Open [Jobs & lineage](http://127.0.0.1:5180/#jobs) on this computer. Paste the
   five-minute pairing code. Keep it private. The 12-hour browser session is tied to
   this stack. Use the same loopback hostname when returning.
2. Choose **Run synthetic check** once. The request processes 61 generated integers
   into 60 differences. The worker deliberately waits 500 ms per difference to
   make the execution observable. No camera, dataset or ML runtime is involved.
3. Refresh while running. The selected job UUID stays in the hash. **Activity** shows
   the last sample and transitions. **All events** expands the retained progress window.
   **Lineage & identifiers** shows the experiment, revision, job, optional training
   run and final verified receipt digest. Attempt UUIDs are separate.
4. Use the browser's offline mode for a few seconds. Live updates stop and the previous
   confirmation remains visible. An offline reload can open the cached application shell
   after initial pairing. It waits for fresh authorized data. Restore connectivity and
   observe the counter catch up. If streaming is unavailable, **Polling** appears.
5. Close the tab. Return through the same link after the worker finishes. Check the
   recorded terminal event and output ID. Start another check only if you want to try
   **Cancel job** and **Confirm cancellation**. A cancellation leaves no published result.

Only explicit operator actions can submit or cancel. A lost submission reply exposes
**Check submission**, which reuses the pending key in the current tab. Reopening the
monitor reads the last job or recent history. It never retries a POST automatically.
An expired session requires pairing again. Stop with `python tools/studio.py down`.
Keep both existing named volumes and the external profile.

## Recover a training job

- Cancel an active job in its details. Sibling seeds stay queued.
- Temporary failures retry from initialization under the same seed and run ID. A deliberate repeat
  after cancellation or terminal failure gets a new run ID.
- For a failed input check, inspect the Prepare job and private storage before retrying. Never
  replace a missing source with a regenerated sample.

## Submit a job from Python

[Start the stack](run-the-private-stack.md) first. From the repository root run this Python example as the local
operator. Repeating it returns the same job. Use a new key for an intentionally new run.
Keep credentials out of logs, browser code, shell history and Git.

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

Use the returned ID to poll. The first read may show a queued, running or completed task.
An explicit cancel sends an empty POST to the job URL with `/cancel` appended.
