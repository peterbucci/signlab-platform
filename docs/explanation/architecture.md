# Architecture

SignLab has a public website that runs without any service and a private Studio that does. This page
explains how the pieces fit and why they are kept apart. For exact addresses, see
[application routes](../reference/routes.md).

## Two applications

SignLab is moving to two user-facing applications: the public **SignLab website** and private **SignLab Studio**. The current static visitor and standalone local tools are transitional entry points, not three permanent products. Reuse their tested camera, evaluation, recording and replay capabilities in Studio through narrowly shared packages rather than cross-app imports. Preserve the standalone launcher until Studio acceptance and rollback are verified in #87 and #114.

The public model-free site has no private API dependency, model, camera permission or upload. A separately approved live build may distribute exactly one reviewed bundle and run on device with explicit camera start. Studio owns the guided experiment lifecycle, including independent evaluation and selected live recognition. Once recognition assets are ready, its camera workers remain independent of FastAPI, PostgreSQL and the training worker; no network or database request is on the frame-to-decision path. Explicitly opted-in results or recordings may be registered after capture through independent, authenticated API requests.

## What runs today

**Browser tools.** The public example and local camera tools use separate entry points. Both run
without Studio, FastAPI, Python workers or PostgreSQL. Once local recognition assets load, training
can stop or restart without interrupting the camera loop.

**Private stack.** The [Compose launcher](../how-to/run-the-private-stack.md) starts five services. PostgreSQL holds the
[catalog](../reference/catalog.md), which a one-shot owner process migrates and verifies. FastAPI
reads metadata and calls restricted [job functions](../reference/jobs.md). One worker extracts
[registered inputs](../reference/studio-dataset.md) and [builds features](../reference/studio-prepare.md). A separate trainer
runs [fits](../reference/studio-train.md) and [evaluations](../reference/studio-evaluate.md). Studio follows every job
through [persisted events](../how-to/monitor-and-recover-jobs.md). The complete lifecycle is
verified on generated data only.

**Command line.** The [worker](../../services/worker/README.md) and [storage](../../packages/storage/README.md)
packages remain usable without the stack.

## Where it is going

[Approved Version 2](product-design.md) defines the route map and ownership. Experiments reference reusable dataset versions and models. Each job has an independent attempt history. Camera sessions pin an approved private model without requiring a new experiment. [Workflow inventory](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-workflow-inventory.md) records reuse and replacement decisions.

PostgreSQL records versioned metadata and lineage. Large artifacts stay in private storage under opaque IDs and digests. Each managed stage registers a reproducible output for the next stage. File import and export remain optional. Studio still opens the camera tools separately. [#87](https://github.com/peterbucci/signlab-platform/issues/87) brings them inside. See the [delivery roadmap](../ROADMAP.md) for the order.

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

Load an allowlisted manifest pinned by digest. Stage and verify all required files before changing the active pointer. Keep one approved previous version for recovery and expose readiness, degraded tracking, stop and retry. A local development candidate must stay outside the normal build outputs. Test cached assets, offline operation after startup and independent rollback. See [performance and detection gates](../reference/performance.md).

### Shared presentation controls

The visitor example and local Live Recognition use the same [React controls](../../apps/demo/src/ui/Controls.tsx) and [design tokens](../../apps/demo/src/ui/controls.css). The public build admits exactly those two files alongside the visitor entry. Buttons, notices and disclosures accept text, children and native HTML properties. The caller handles state, routing and effects. Neither the controls nor their styles load a tracker, a model, a service client or a remote resource.

The demo owns this interface until Studio needs it. Extract genuinely shared controls and tested recognition capabilities into small packages when integration needs them, keeping both builds independent. Do not import one application from the other.

## Research workspace

In the diagram, the worker process stands for both the extraction worker and the trainer. The bundle
review on the right is a manual release decision.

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

| Component | Owns | Must stay out |
| --- | --- | --- |
| `apps/demo` (public website and transitional local entry) | Static visitor example; separate local capture/replay build pending Studio replacement | Private research API clients in the public build, database credentials, raw uploads in the public build |
| `apps/studio` | Guided experiment lifecycle, editor forms, run/evaluation browser, sweep controls, accessible charts, resumable progress, shared browser recognition workers | Server-side ML execution, inference on the React main thread, browser paths to private files |
| `services/api` | FastAPI, typed validation, queries, queue submission, SSE and access controls | TensorFlow, Keras, MediaPipe, synchronous training |
| `services/worker` | Extraction, training, validation, sweeps and exports in isolated processes | UI state and general public network ingress |
| `packages/contracts` | Versioned schemas, generated TypeScript types, parity fixtures and digest rules | Runtime model dependencies |
| Storage | PostgreSQL metadata, job leases, append-only events, managed private content-addressed artifacts | Model bytes in ordinary list responses or Git |

Start with one loopback-only operator. Restrict origins, authenticate write operations and resolve opaque asset IDs against approved roots. Reject path traversal and links outside those roots. A hosted service would first need explicit authentication, ownership checks, isolation and retention policies. Keep large objects in managed private storage resolved by opaque IDs, with local storage initially and an object-store adapter later. Register immutable outputs, integrity digests and lineage; do not require file export and re-upload between stages. Reference MLflow evidence by immutable run ID where available. The operational database owns job status.

### One job, end to end

1. The editor holds unsaved changes locally. Submit an immutable specification with digests for the inputs, split, transforms and software plus a seed. Reject an incompatible feature shape before scheduling.
2. `POST /jobs` accepts an idempotency key. One transaction creates the queued job and a first event. A retry with the same key and payload returns the existing ID. A conflicting payload returns a conflict.
3. A worker atomically claims a pending job with a lease and attempt token. Heartbeats renew ownership. Fence stale writes and limit local concurrency to one heavy job initially. Bound native thread pools and test the effect on the camera.
4. Write checkpoints to a temporary location. Verify hashes and atomically promote a manifest before committing a successful terminal state. Check cancellation at safe boundaries. On crash, recover an expired lease within a retry limit and preserve the audit trail.
5. `GET /jobs/{id}/events` streams bounded batches with a durable cursor. Resume from the last event ID or fall back to status polling. Keep a rolling log window in the browser. Reloads must never submit work.
6. `GET /catalog/runs` returns paginated summaries. Fetch `/catalog/runs/{id}` and a panel resource only on demand. Cancel obsolete requests and cache by run, artifact digest, projection settings and schema version. Test that the overview never loads hidden comparisons or embeddings.

### Why this design

In a local Streamlit 1.52.2 AppTest session, median Compare Runs reruns rose from about 125 to 233 ms after visiting the training screen. Building a single visible curve reduced a separate warm rerun from 122 to 44 ms. These measurements include Python-side cleanup and exclude browser paint. They motivate two separate tests for the replacement, one for workload isolation and one for rendering only the selected view. They are not browser demo benchmarks.

## Desktop trust boundary

The [Windows desktop app](../how-to/run-the-desktop-app.md) wraps the same Studio build.

The sandboxed renderer uses the same Vite bundle, with schema validators compiled at build time. Its isolated origin can read only the application assets and the existing monitor routes. A narrow preload exposes setup, start, generated sample and camera tool actions. No generic IPC, filesystem or process access is exposed. Camera permissions stay denied in the shell. The main process checks availability before opening one of five fixed loopback destinations.

The local owner profile and Docker Desktop account must be trusted. A user with Docker control already controls these services. A short-lived proof derived from the existing owner credentials travels over private pipes to the checked API container. FastAPI issues its normal session. The main process retains it in memory and renews on use after eleven hours or once on an authorization rejection. The renderer receives neither secret. No credentials are sent to a host listener. Ambiguous requests are never automatically replayed by the bridge. Per-request Docker exec adds latency. The ordinary browser, service worker and operator paths remain separate.
