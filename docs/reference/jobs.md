# Jobs and events

The private stack keeps its job queue in PostgreSQL. Workers claim jobs over HTTP and publish verified
results. To run, watch, cancel or retry a job, see
[Monitor and recover jobs](../how-to/monitor-and-recover-jobs.md).

## Job types

| Request format | Handler | Claimed by |
| --- | --- | --- |
| `signlab-job/1` | `synthetic`. A fixed check with five stage shapes. | `worker` |
| `studio-extract/1` | `raw` or `video`. [Registered inputs](studio-dataset.md). | `worker` |
| `studio-prepare/1` | `preview` or `build`. [Prepare](studio-prepare.md). | `worker` |
| `studio-train/1` | `fit`. [Training limits and data checks](studio-train.md). | `trainer` |
| `studio-evaluate/1` | `score`. [Evaluation](studio-evaluate.md). | `trainer` |

There is no real export job yet. A job belongs to an experiment revision, and a training job also belongs
to one run with one seed. Retries add attempts to the same job.

## Endpoints

| Caller | Endpoint | Result |
| --- | --- | --- |
| Operator | `POST /jobs` | 202 with the job ID. Needs an `Idempotency-Key` of 1–96 ASCII letters, digits, underscores or hyphens. The same key with a different request returns 409. |
| Operator | `GET /jobs/{id}` | Status, stage, attempts, lease, event cursor, run ID and output ID. Unknown IDs return 404. |
| Operator | `POST /jobs/{id}/cancel` | Cancels queued or running work at once. Finished jobs stay unchanged. |
| Consumer | `POST /queue/claim` | 204 when idle, otherwise the request, job ID, attempt ID and a secret token |
| Consumer | `POST /queue/claim-fit` | The same for fits and evaluations |
| Consumer | `POST /queue/{id}/heartbeat` | Renews the lease for 15 seconds |
| Consumer | `POST /queue/{id}/fail` | Only `transient` and an expired lease can retry. `invalid_output` and `handler_error` are final. |
| Consumer | `POST /queue/{id}/complete` | Takes the token and result SHA-256. Safe to repeat. A stale token or a different result returns 409, and invalid bytes return 422. |

Studio submits through paired `/monitor` routes. Requests need a fixed length of up to 4096 bytes, or
65,536 for Prepare. Browser origins are rejected. Unknown versions, handlers, fields, limits or IDs return
422.

## Synthetic jobs

A synthetic job computes the differences between 2–64 integers from −1000 to 1000. It tests the queue, not
a model. It uses one thread and one to three attempts. See the
[source](../../packages/contracts/src/signlab_contracts/jobs.py),
[schema](../../packages/contracts/jobs/schema.json), [TypeScript](../../packages/contracts/jobs/types.ts)
and [fixture](../../packages/contracts/synthetic/manifest.json).

| Stage | Additional required values, all from the fixture |
| --- | --- |
| Extraction | Raw dataset version and extractor |
| Preprocessing | Extraction ID, feature plan and grouped split |
| Training | Preprocessing ID, model, split and integer seed from 0 through 2147483647 |
| Evaluation | Registered model ID, raw version, split and validation or independent scope |
| Export | Registered model ID and report target |

The command line accepts the same request or a standalone manifest. Invalid input exits with 2.

## Leases and recovery

- A worker polls once a second and renews its lease every four seconds. An expired token cannot write, even
  if the job still shows as running until the next poll.
- One job has one live attempt at a time. Canceling blocks publication immediately, although the worker may
  take a moment to stop.
- A new submission key can repeat a seed on purpose and creates a new training run. A retry never does.
- Each state change is saved with its event. Tokens, paths and error text never appear in events.

## Publication

The worker writes a result to `signlab-studio-dev_job-results` under its SHA-256 name and never replaces an
existing file. The API checks the bytes, job, attempt and input before it registers the output and marks the
job successful. A file on disk alone is not a published result.

## Studio session boundaries

Keep this single-operator deployment on loopback. It has no user accounts.

- Studio proxies only `/monitor/`. It needs a same-origin request and a signed, HttpOnly,
  `SameSite=Strict` cookie. No password, token or pairing code reaches the built app, URL or local storage.
- The monitor lists the latest 12 jobs, starts the synthetic check and cancels a selected job. Worker and
  catalog tokens cannot read events.
- Offline, the browser keeps only static files and the selected job ID, never job data.
- Workers report two counts, which must match the pinned input. A report cannot renew a lease or change an
  outcome.
- The launcher derives the operator and dispatcher credentials from the owner secret. The worker gets only a
  token that changes at each launch.

## Event replay

Read events from `GET /jobs/{id}/events` with the operator token, or `GET /monitor/jobs/{id}/events` in a
paired browser. Use `?after=N` for events after a sequence number and `stream=true` for Server-Sent Events.
`Last-Event-ID` takes precedence. Invalid cursors return 422.

| Cursor | Response |
| --- | --- |
| Omitted, past the end or older than the kept history | A fresh window with the current state and `reset` true |
| Already at the end | Current state, no events |
| Within the kept window | Newer events in order, with the current state |

Every state change is kept. Progress is limited to the latest 16 samples per job, and one response has at
most 23 events. Each stream message holds a `signlab-events/1` batch. Streams send at most two updates a
second and close at the end of the job or after about a minute, when the browser reconnects. After an error
or nine seconds of silence, Studio polls every 1.5 seconds until streaming works again.
