# Jobs and events

PostgreSQL owns dispatch state for the private Studio stack. Workers claim jobs over HTTP and
publish verified results. To run, watch, cancel or retry a job, see
[Monitor and recover jobs](../how-to/monitor-and-recover-jobs.md).

## Job types

| Request format | Handler | Claimed by |
| --- | --- | --- |
| `signlab-job/1` | `synthetic`. A fixed check with five stage shapes. | `worker` |
| `studio-extract/1` | `raw` or `video`. [Registered inputs](studio-dataset.md). | `worker` |
| `studio-prepare/1` | `preview` or `build`. [Prepare](studio-prepare.md). | `worker` |
| `studio-train/1` | `fit`. [Training limits and data checks](studio-train.md). | `trainer` |
| `studio-evaluate/1` | `score`. [Evaluation](studio-evaluate.md). | `trainer` |

Real handlers have no export stage yet. Export exists only as a synthetic contract.

A job belongs to an experiment revision. A training job also references one seed-specific run.
Failures and reclaims add attempts to that job. Only the fenced success transaction registers a
receipt. Intake counts checked clips. The synthetic check counts adjacent sample differences.
Neither count asserts model quality, training progress or successful publication.

## Endpoints

| Caller | Endpoint | Result |
| --- | --- | --- |
| Operator | `POST /jobs` | 202 with stable job ID. Required `Idempotency-Key` is 1–96 ASCII letters, digits, underscores or hyphens, scoped to this single workspace. Reusing a key with a different validated request returns 409. |
| Operator | `GET /jobs/{id}` | Status, stage, attempt count and limit, lease deadline, event cursor, training run ID where applicable and committed output ID when successful. Unknown IDs return 404. |
| Operator | `POST /jobs/{id}/cancel` | Invalidate the lease and mark queued or running work cancelled immediately. Terminal states stay unchanged. |
| Consumer | `POST /queue/claim` | 204 when idle, otherwise the pinned request, job ID, attempt ID and fresh secret token. |
| Consumer | `POST /queue/{id}/heartbeat` | Supply the attempt token to renew a live lease for 15 seconds. |
| Consumer | `POST /queue/{id}/fail` | Supply token and reason. Only `transient` or lease expiry can retry. `invalid_output` and `handler_error` are terminal. |
| Consumer | `POST /queue/{id}/complete` | Supply token and SHA-256. Same winner and digest replay successfully. A stale token or conflicting completion returns 409. Invalid bytes return 422. |

Studio submits its own jobs through paired `/monitor` routes. Training workers claim from
`POST /queue/claim-fit`, which serves both fits and evaluations.

Historical `/catalog/runs` reads and the standalone `--manifest` CLI remain available. Request bodies require a fixed length
up to 4096 bytes. Prepare submissions from Studio may use 65,536. Browser origins are rejected. Unknown versions, handlers, fields,
resource limits and fixture IDs fail validation with 422. There is no inline fallback.

## Synthetic contracts and resource limits

See the [Pydantic source](../../packages/contracts/src/signlab_contracts/jobs.py),
[generated schema](../../packages/contracts/jobs/schema.json) and
[TypeScript](../../packages/contracts/jobs/types.ts). All five v1 requests explicitly select
the synthetic adjacent-differences function. Each accepts a bounded synthetic manifest,
one thread and one to three total attempts. The CLI accepts the same envelope or the
original standalone manifest. Receipt digests include the complete normalized request
fingerprint, job and attempt. Synthetic reports cannot establish model quality or authorize
a camera session.

The versioned [fixture](../../packages/contracts/synthetic/manifest.json) contains 2–64 signed integer samples
from −1000 to 1000. Invalid command-line input returns exit code 2 and a JSON error on stderr. API writes
require a fixed Content-Length. Completion checks the result length against the submitted sample count.

| Stage | Additional required values in the fixture namespace |
| --- | --- |
| Extraction | Raw dataset version and extractor |
| Preprocessing | Extraction ID, feature plan and grouped split |
| Training | Preprocessing ID, model, split and integer seed from 0 through 2147483647 |
| Evaluation | Registered model ID, raw version, split and validation or independent scope |
| Export | Registered model ID and report target |

These references are closed synthetic identifiers. No user-supplied path, script,
private model or participant file can be selected. The Compose `worker` service processes
one job at a time with one CPU, 768 MiB, 128 processes/threads and one thread per native
library. It polls once a second, renews every four seconds during computation and checks
ownership before staging. Errors are bounded codes. There is no buffered log stream.

## Storage and permission boundaries

[Migration 005](../../packages/storage/migrations/005_durable_jobs.sql) extends the
[existing catalog](catalog.md) in place. Leave migrations 001–004 and existing volumes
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
The `signlab_dispatch` login can execute queue and progress functions and has no table grants.
The API authorizes each role separately. The worker gets a rotating service token and
no database or operator secret. Keep the loopback deployment private. This is a trusted
single-operator development system.

## Publication

The worker writes a temporary receipt on `signlab-studio-dev_job-results`, flushes and
syncs it, installs the SHA-256 name without replacement and verifies the bytes. Linux
uses a same-volume hard link and directory sync. Windows uses a no-replace rename.
The API verifies receipts on the read-only results volume. It checks bounded canonical
bytes, digest, job, attempt, input fingerprint and output shape. The final locked transaction
registers the artifact and verified observation, ends the attempt and records success.
A filesystem entry alone is never a published output. Replaying completion after a lost
response returns the committed identity.

To restart safely or restore data, follow
[Back up and restore the catalog](../how-to/back-up-the-catalog.md).

## Studio session boundaries

- The loopback Studio container proxies only `/monitor/` to FastAPI with buffering off.
  A same-origin browser request and a signed, path-scoped HttpOnly SameSite=Strict cookie
  are required. Writes also check the origin. No database credential, operator token,
  worker token or pairing code enters the built application, URL or local storage.
  Keep this trusted local deployment off public networks. It has no multi-user ACLs.
- The monitor lists the latest 12 jobs, can start the fixed synthetic check and can
  cancel a selected job. The worker and catalog tokens cannot read the event API.
  The existing operator and worker routes retain their independent authorization.
- The browser remembers a selected UUID. After successful connection the offline shell
  caches only the static entry document, scripts and styles. It excludes API responses,
  credentials and job data. Existing plans and study views remain independently usable.
- Worker payloads use [signlab-progress/1](../../packages/contracts/src/signlab_contracts/jobs.py).
  A token and two bounded integer counts are the only data fields. The total must match
  the pinned input. Duplicate counts are harmless. Regressions, stale tokens and expired
  leases fail. Reports cannot renew ownership, revive a cancelled job or change its outcome.
  No paths, participant labels, logs or raw exceptions enter the progress protocol.

## Event replay

Use the existing jobs operator bearer token for `GET /jobs/{id}/events`, or the paired
browser session for `GET /monitor/jobs/{id}/events`. Both read the same PostgreSQL
snapshot. Supply `?after=N` for events strictly after a per-job sequence. Add
`stream=true` to receive Server-Sent Events. A valid `Last-Event-ID` takes precedence.
Negative, malformed or unsafe cursors return 422.

| Cursor | Response |
| --- | --- |
| Omitted, beyond the head or behind retained history | Replace the window with a bounded replay and current state. `reset` is true. |
| Already at the head | Current state with an empty delta. |
| Within the retained window | Ordered events newer than the cursor, with the current state and pruning watermark. |

[Migration 006](../../packages/storage/migrations/006_job_progress.sql) keeps all immutable
lifecycle rows, including the outcome of each attempt, separately from the latest
16 progress samples per job. The job lock serializes both event sources. A single
snapshot contains at most 23 events. Only the dispatcher can execute the new functions.
Restoration compares the new progress table along with the original application tables.

Every SSE message contains a `signlab-events/1` batch and an ID equal to its committed
head. The API queries at most twice per second per live stream and releases its database
connection between batches. An unchanged active job gets a snapshot approximately every
four seconds. Streams close on terminal state or after about one minute for reauthorization.
The browser limits updates to four renders per second, validates order and rejects
unverified success. After a stream error or nine seconds of silence, reads switch to
1.5-second polling intervals. After three successful polls Studio tries streaming again.
Inputs retain the 4096-byte request cap. Studio rejects stream messages over 16,384
characters. The verification checks the 16 KiB wire budget on the synthetic responses.
An expired lease bars writes even while waiting for a poller to reclaim the job.
