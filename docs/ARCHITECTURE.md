# Architecture

## Approved target and transition (2026-12-22)

[Approved Version 2](DESIGN.md) defines the route map and ownership. Experiments reference reusable dataset versions and models. Each job has an independent attempt history. Camera sessions pin an approved private model without requiring a new experiment. [Workflow inventory](WORKFLOWS.md) records reuse and replacement decisions.

SignLab will have two user-facing applications: the public **SignLab website** and private **SignLab Studio**. The current static visitor and standalone local tools are transitional entry points, not three permanent products. Reuse their tested camera, evaluation, recording and replay capabilities in Studio through narrowly shared packages rather than cross-app imports. Preserve the standalone launcher until Studio acceptance and rollback are verified in #87 and #114.

The public model-free site has no private API dependency, model, camera permission or upload. A separately approved live build may distribute exactly one reviewed bundle and run on device with explicit camera start. Studio owns the guided experiment lifecycle, including independent evaluation and selected live recognition. Once recognition assets are ready, its camera workers remain independent of FastAPI, PostgreSQL and the training worker; no network or database request is on the frame-to-decision path. Explicitly opted-in results or recordings may be registered after capture through independent, authenticated API requests.

**Planned infrastructure.** PostgreSQL will be the system of record for datasets and versions, extraction and preprocessing outputs, grouped splits, feature plans, training configurations, job attempts/events, trained model versions, evaluation datasets and runs, metrics and lineage. Large artifacts remain in managed private storage addressed by opaque IDs and digests. Each successful stage registers a reproducible output that the next stage selects; import/export is optional, never the ordinary pipeline transport. FastAPI validates requests and serves metadata; durable Python workers execute heavyweight jobs. See the [delivery roadmap](ROADMAP.md) for acceptance and release ordering.

**Implemented development stack (#18).** The [Compose launcher](STACK.md) serves the existing
Studio build alongside a single-process FastAPI service, disposable PostgreSQL and a separate
bounded synthetic consumer. The API checks database connectivity and holds one volatile job.
The current Studio views still use local plans and aggregate results. The database has no
domain tables. #19 owns the catalog and migrations, #20 durable dispatch and #21 progress.

## Current browser implementation (before consolidation)

The existing public example and local camera tools use separate entry points. Both run without Studio, FastAPI, Python workers or PostgreSQL. Once local recognition assets load, training can stop or restart without interrupting the camera loop.

## Browser routes and data flow

Run these commands from `apps/demo` after [installing the dependencies](../apps/demo/README.md). The study covers five isolated gestures, **Hello**, **No**, **Please**, **Thank you** and **Yes**. The public example illustrates Hello. It provides no live accuracy evidence.

| Mode | Routes and actions | Inputs and outputs |
| --- | --- | --- |
| Public site · `npm run dev` or `npm run build` | **Overview** at `/`, **Studio** storyboard at `/#/studio`, **Demo** at `/#/demo` (also `/#/example`), **Engineering** at `/#/engineering`, **Research** at `/#/research` and **About** at `/#/about`. | Static assets supply the illustration. No camera permission, model, file picker, uploads or research requests. |
| Local tools · `npm run demo` without models | **Live Recognition** opens in preview mode. **Camera Help** and **Record & Annotate** remain available. | Preview stays in the tab. Recording and annotation can read selected video and review files and write private video, timing, labels and manifests to local storage. |
| Local tools · `npm run demo` with verified models and hand tracker | The same local tools with recognition enabled, plus **Evaluation** for guided tests and saved attempts. | On-device workers turn frames into hand coordinates and predictions. Guided tests can export scores and optional diagnostics. Saved-attempt comparison reads diagnostic JSON locally with the camera off. |
| Future approved public live release | Keep the example available. Offer an explicit camera start on the visitor page only after release approval. Keep local research routes excluded. | Distribute only reviewed models and matching tracker assets. Process frames on device. Fall back to the example when recognition is unavailable. |
| Private Studio (target) | One guided workspace for datasets, extraction, preprocessing, training, independent evaluation, comparison and embedded local camera tools through [#87](https://github.com/peterbucci/signlab-platform/issues/87). | Research API registers stage outputs and lineage. Approved recognition runs in isolated browser workers; private artifacts use authorized opaque IDs. |

The local launcher serves a temporary build on loopback. Adding desktop exports there cannot enable recognition in the public `dist/` output. Public release checks cover direct links, deferred code and static assets. Keep recordings, annotation files and landmark diagnostics outside the repository and deployment tree.

The public site and model distribution have separate release decisions. An approved live build requires [device qualification](https://github.com/peterbucci/signlab-platform/issues/17) and [review of the exact bundle and its distribution rights](https://github.com/peterbucci/signlab-platform/issues/33). See the [verification commands](../apps/demo/README.md#verify-from-appsdemo) and [release rehearsal](https://github.com/peterbucci/signlab-platform/issues/90).

### Shared presentation controls

The visitor example and local Live Recognition use the same [React controls](../apps/demo/src/ui/Controls.tsx) and [design tokens](../apps/demo/src/ui/controls.css). The public build admits exactly those two files alongside the visitor entry. Buttons, notices and disclosures accept text, children and native HTML properties. The caller handles state, routing and effects. Neither the controls nor their styles load a tracker, a model, a service client or a remote resource.

The demo owns this interface until Studio needs it. Extract genuinely shared controls and tested recognition capabilities into small packages when integration needs them, keeping both builds independent. Do not import one application from the other.

### Local navigation and existing bookmarks

Open existing local bookmarks at the local launcher's address. The public site sends unknown hash routes back to **Overview**. It never forwards visitors to a private workspace.

| Previous name | Current destination | Local route or location |
| --- | --- | --- |
| Demo | Live Recognition | `/` |
| Guide | Camera Help | `/#/guide` beside the camera |
| Accuracy | Evaluation → Guided Recognition Test | `/#/accuracy` with verified assets |
| Replay | Evaluation → Re-evaluate Saved Attempts | `/#/replay` with verified assets |
| Sessions | Record & Annotate | `/#/sessions` |
| Recognition Analysis | Error Analysis | Within guided test results when gesture review is enabled and scores are visible |
| Experiments | Experiment Explorer (planned in Studio) | Open the [offline archive](../README.md#open-an-old-experiment) today |

See the [visitor walkthrough](../apps/demo/README.md#visitor-site) and [file guide](../apps/demo/README.md#open-saved-work) for the steps to inspect a saved attempt or resume video annotation.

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

The diagram describes the planned service architecture. Today [Studio](../apps/studio/README.md) edits plans and shows aggregate results including the [model grid](CROSS_RESULTS.md). The [worker](../services/worker/README.md) and [storage](../packages/storage/README.md) remain usable from the command line. Only synthetic jobs cross the development API. Database migrations and the managed research pipeline remain planned.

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
6. `GET /runs` returns paginated summaries. Fetch `/runs/{id}` and a panel resource only on demand. Cancel obsolete requests and cache by run, artifact digest, projection settings and schema version. Test that the overview never loads hidden comparisons or embeddings.

### Why this design

In a local Streamlit 1.52.2 AppTest session, median Compare Runs reruns rose from about 125 to 233 ms after visiting the training screen. Building a single visible curve reduced a separate warm rerun from 122 to 44 ms. These measurements include Python-side cleanup and exclude browser paint. They motivate two separate tests for the replacement, one for workload isolation and one for rendering only the selected view. They are not browser demo benchmarks.
