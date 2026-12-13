# Target architecture

**Decision**  Separate a static camera demo from a local research workspace. React and TypeScript power both interfaces. The training service can be stopped, slow or upgrading while the demo continues to recognize gestures after its assets have loaded.

## Camera to result

```mermaid
flowchart TD
    camera["Camera and media timestamps"] --> frame["Transfer latest frame"]
    frame --> vision["MediaPipe worker"]
    vision --> event["Timestamped gesture detector"]
    event --> infer["ONNX worker and decision policy"]
    infer --> ui["Stable result in React"]
    bundle["Verified local assets"] --> vision
    bundle --> infer
    ui --> feedback["Optional local correction"]
```

Reuse the [existing web application](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web) and keep the production WASM path as the reference. Use a video frame callback, timestamp capture at the source and transfer ownership of disposable bitmaps. Process one frame at a time with a single replaceable waiting slot. Track every loss. A late frame cannot be treated as a fresh hand observation.

The detector distinguishes inactivity, a candidate gesture, unrelated motion and a decision too uncertain to accept. Test short gaps and consecutive gestures explicitly. Render React state transitions immediately, throttle diagnostics and avoid per-frame React state or base64 encoding. No database, telemetry, WebSocket or HTTP request belongs between capture and a decision.

Load an allowlisted manifest pinned by digest. Stage and verify all required files before changing the active pointer. Keep one approved previous version for recovery and expose readiness, degraded tracking, stop and retry. A local development candidate must stay outside the normal build outputs. Test cached assets, offline operation after startup and independent rollback. See [performance and detection gates](PERFORMANCE.md).

## Research workspace

```mermaid
flowchart TD
    studio["React Studio"] -->|typed requests| api["FastAPI"]
    api -->|query or enqueue| db[("PostgreSQL")]
    db -->|leased job| worker["Python worker process"]
    worker -->|progress and final state| db
    worker -->|immutable output| store["Private artifact store"]
    db -->|event cursor| api
    api -->|SSE progress| studio
    store -->|approved metadata| api
    store --> review["Offline bundle review"]
    review -->|approved static files only| assets["Demo assets"]
```

### Boundaries

| Proposed component | Owns | Must stay out |
| --- | --- | --- |
| `apps/demo` | Static Vite build, camera lifecycle, worker orchestration, replay, optional local feedback | API clients, database credentials, raw uploads |
| `apps/studio` | Editor forms, run browser, sweep controls, accessible charts, resumable progress | Model execution, browser paths to private files |
| `services/api` | FastAPI, typed validation, queries, queue submission, SSE and access controls | TensorFlow, Keras, MediaPipe, synchronous training |
| `services/worker` | Extraction, training, validation, sweeps and exports in isolated processes | UI state and general public network ingress |
| `packages/contracts` | Versioned schemas, generated TypeScript types, parity fixtures and digest rules | Runtime model dependencies |
| Storage | PostgreSQL metadata, job leases, append-only events, local content-addressed files | Model bytes in ordinary list responses or Git |

Start with one loopback-only operator. Restrict origins, authenticate write operations and resolve opaque asset IDs against approved roots. Reject path traversal and links outside those roots. A hosted service would first need explicit authentication, ownership checks, isolation and retention policies. Keep large objects local initially and allow an object-store adapter later. Reference MLflow evidence by immutable run ID where available. The operational database owns job status.

### One job, end to end

1. The editor holds unsaved changes locally. Submit an immutable specification with digests for the inputs, split, transforms and software plus a seed. Reject an incompatible feature shape before scheduling.
2. `POST /jobs` accepts an idempotency key. One transaction creates the queued job and a first event. A retry with the same key and payload returns the existing ID. A conflicting payload returns a conflict.
3. A worker atomically claims a pending job with a lease and attempt token. Heartbeats renew ownership. Fence stale writes and limit local concurrency to one heavy job initially. Bound native thread pools and test the effect on the camera.
4. Write checkpoints to a temporary location. Verify hashes and atomically promote a manifest before committing a successful terminal state. Check cancellation at safe boundaries. On crash, recover an expired lease within a retry limit and preserve the audit trail.
5. `GET /jobs/{id}/events` streams bounded batches with a durable cursor. Resume from the last event ID or fall back to status polling. Keep a rolling log window in the browser. Reloads must never submit work.
6. `GET /runs` returns paginated summaries. Fetch `/runs/{id}` and a panel resource only on demand. Cancel obsolete requests and cache by run, artifact digest, projection settings and schema version. Test that the overview never loads hidden comparisons or embeddings.

### Why this design

In a local Streamlit 1.52.2 AppTest session, median Compare Runs reruns rose from about 125 to 233 ms after visiting the training screen. Building a single visible curve reduced a separate warm rerun from 122 to 44 ms. These measurements include Python-side cleanup and exclude browser paint. They motivate two separate tests for the replacement, one for workload isolation and one for rendering only the selected view. They are not browser demo benchmarks.
