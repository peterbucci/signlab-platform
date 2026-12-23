# Durable Studio jobs

[Start the private stack](STACK.md) with `python tools/studio.py`. The database owns
dispatch state. Only the separate worker executes the synthetic task. Studio's existing
views, the public site, standalone recognition and offline research CLIs run independently.

## Submit a smoke task

Start the stack first. From the repository root run this Python example as the local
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

| Caller | Endpoint | Result |
| --- | --- | --- |
| Operator | `POST /jobs` | 202 with stable job ID. Required `Idempotency-Key` is 1–96 ASCII letters, digits, underscores or hyphens, scoped to this single workspace. Reusing a key with a different validated request returns 409. |
| Operator | `GET /jobs/{id}` | Status, stage, attempt count and limit, lease deadline, event cursor, training run ID where applicable and committed output ID when successful. Unknown IDs return 404. |
| Operator | `POST /jobs/{id}/cancel` | Invalidate the lease and mark queued or running work cancelled immediately. Terminal states stay unchanged. |
| Consumer | `POST /queue/claim` | 204 when idle, otherwise the pinned request, job ID, attempt ID and fresh secret token. |
| Consumer | `POST /queue/{id}/heartbeat` | Supply the attempt token to renew a live lease for 15 seconds. |
| Consumer | `POST /queue/{id}/fail` | Supply token and reason. Only `transient` or lease expiry can retry. `invalid_output` and `handler_error` are terminal. |
| Consumer | `POST /queue/{id}/complete` | Supply token and SHA-256. Same winner and digest replay successfully. A stale token or conflicting completion returns 409. Invalid bytes return 422. |

The internal #18 `/runs` smoke protocol is replaced. Historical `/catalog/runs` reads and
the standalone `--manifest` CLI remain available. Request bodies require a fixed length
up to 4096 bytes. Browser origins are rejected. Unknown versions, handlers, fields,
resource limits and fixture IDs fail validation with 422. There is no inline fallback.

## Contracts and resource limits

See the [Pydantic source](../packages/contracts/src/signlab_contracts/jobs.py),
[generated schema](../packages/contracts/jobs/schema.json) and
[TypeScript](../packages/contracts/jobs/types.ts). All five v1 requests explicitly select
the #18 synthetic adjacent-differences function. Each accepts a bounded synthetic manifest,
one thread and one to three total attempts. The CLI accepts the same envelope or the
original standalone manifest. Receipt digests include the complete normalized request
fingerprint, job and attempt. Synthetic reports cannot establish model quality or authorize
a camera session.

| Stage | Additional required values in the fixture namespace |
| --- | --- |
| Extraction | Raw dataset version and extractor |
| Preprocessing | Extraction ID, feature plan and grouped split |
| Training | Preprocessing ID, model, split and integer seed from 0 through 2147483647 |
| Evaluation | Registered model ID, raw version, split and validation or independent scope |
| Export | Registered model ID and report target |

These references are closed synthetic identifiers. No user-supplied path, script,
private model or participant file can be selected. The local Compose worker processes
one job at a time with one CPU, 256 MiB, 32 processes/threads and one thread per native
library. It polls once a second, renews every four seconds during computation and checks
ownership before staging. Errors are bounded codes. There is no buffered log stream.

## Storage and permission boundaries

[Migration 005](../packages/storage/migrations/005_durable_jobs.sql) extends the
[existing catalog](CATALOG.md) in place. Leave migrations 001–004 and existing volumes
intact. Any identity-only job without a request stays inert. Imports never enqueue work.
A synthetic experiment revision is initialized on first submission, outside the archive.

- `execution_job` pins one request and key. A key lock serializes duplicate submissions
  before any run creation. A new training submission creates a Studio `training_run`
  with its seed and a reusable configuration. A fresh key can intentionally repeat a seed.
- `job_attempt` records a distinct ordinal, UUID, token and outcome for every claim.
  Training also links the same UUID into #19 `attempt` for later checkpoint lineage.
  Attempts never allocate another training run. Retry returns the run to planned.
- `FOR UPDATE SKIP LOCKED` locks one available job. A partial unique index permits
  one live attempt per job. Each poll reaps up to 16 expired leases using PostgreSQL
  time. Without a poller an expired job can still display running with a past deadline.
  An expired token already loses write authority, even before reclamation.
- Worker transitions and cancellation lock the job. A final lease check rolls back
  writes delayed past expiry. Cancellation fences publication immediately. In-flight
  computation may finish before the consumer observes rejection.
- `job_event` appends a reason, resulting state, attempt ordinal and database timestamp
  in the same transaction as each transition. Per-job sequences start at one. Heartbeat
  timestamps live on attempts. No tokens, paths or exception text enter events.

The launcher derives independent jobs and dispatcher credentials from the retained
owner secret with separate HMAC labels. It never rewrites the #19 profile. Only migration
and the trusted API receive the dispatcher password. The catalog login remains read-only.
The `signlab_dispatch` login can execute the five queue functions and has no table grants.
The API authorizes each role separately. The worker gets a rotating service token and
no database or operator secret. Keep the loopback deployment private. This is a trusted
single-operator development system.

## Publication and recovery

The worker writes a temporary receipt on `signlab-studio-dev_job-results`, flushes and
syncs it, installs the SHA-256 name without replacement and verifies the bytes. Linux
uses a same-volume hard link and directory sync. Windows uses a no-replace rename.
The API sees only this dedicated synthetic volume read-only. It checks bounded canonical
bytes, digest, job, attempt, input fingerprint and output shape. The final locked transaction
registers the artifact and verified observation, ends the attempt and records success.
A filesystem entry alone is never a published output. Replaying completion after a lost
response returns the committed identity.

Stop and restart with `python tools/studio.py down` and `python tools/studio.py`.
Keep both named volumes and the credential file. A crash can leave an unregistered
temporary or complete file. Retain it for inspection. Never infer success from a directory
scan or overwrite an existing object. A database dump covers metadata alone. Preserve
the matching results volume separately and verify hashes before trusting restored bytes.
Independent research backup stays with #11.

Run `python tools/studio.py check` with Linux containers. The
[isolated exercise](../tests/catalog_jobs.py) races duplicate submissions and two
consumers, exits a process with a partial file, waits for actual expiry, retries and
races completions. It tests cancellation, failed attempts, cross-attempt substitution,
catalog access, all five worker contracts and restart with pending work. The
[restore check](../tests/catalog_restore.py) compares every application table and the
ordered lifecycle after restoring the synthetic dump into a new database.

## Handoff

- **#21** can read committed events by `(job_id, seq)` after a cursor. Add a scoped read
  function, versioned bounded progress payloads, retention and replay semantics, SSE
  and polling fallback. Test two API processes, reconnects, gaps and duplicate cursors.
  Reloads must use the existing ID. No streaming endpoint or progress UI ships here.
- **#23** must register and browse raw dataset versions independently of preprocessing.
  The current `dataset_summary` joins preprocessing and lists derived outputs. Add a raw
  projection keyed by dataset version with provenance, permissions and coverage. Test
  zero and multiple derived outputs with one visible version in either case.
- **Later stages** need versioned real handlers and foreign keys to authorized source
  versions, extraction inputs, feature plans, splits, configurations and approved models.
  Add attempt-scoped output manifests for multiple files, real checkpoint pins, evaluation
  protocol and export lineage, appropriate cancellation points, resource budgets and
  storage-side hash verification before enabling those handlers. Keep large bytes out
  of PostgreSQL and the API. Preserve the historical import and approval guards.
