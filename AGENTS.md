# SignLab Platform engineering guide

Keep live recognition independent of research jobs. A smooth preview can still miss a gesture.
Check which frames reach the detector and which decisions reach the user.

## Working in this repository

1. Read the [GitHub issue](https://github.com/peterbucci/signlab-platform/issues) for scope,
   dependencies and acceptance criteria. Track priority and status in the
   [private project](https://github.com/users/peterbucci/projects/9). Use the
   [roadmap](docs/ROADMAP.md) for milestones and [architecture](docs/explanation/architecture.md) for boundaries.
2. Check `git status --short --branch` and any instructions closer to the files you will change.
   Preserve unrelated edits. Identify the owning component, one failure case and the test that
   will demonstrate success.
3. Keep each change focused on one behavior. Add directories when the first implementation or
   test needs them. Avoid empty scaffolding and unrelated rewrites during a port.

## Where code belongs

The table below describes target responsibilities. See the [development baseline](docs/how-to/set-up-development.md), [private stack](docs/how-to/run-the-private-stack.md) and [catalog](docs/reference/catalog.md) for current commands. FastAPI serves persistent PostgreSQL metadata. The worker consumes [durable jobs](docs/reference/jobs.md). Studio [replays progress](docs/how-to/monitor-and-recover-jobs.md) for [intake](docs/reference/studio-dataset.md) and [managed training](docs/reference/studio-train.md). [Independent evaluation](docs/reference/studio-evaluate.md) is limited to generated groups. Keep the proposed [PopSign pilot](docs/research/popsign-pilot.md) separate. Keep storage and research CLIs independent.

Build the two target user-facing applications (public SignLab website and private SignLab Studio) and services independently in one repository. Until #87 and #114 are accepted, preserve the existing standalone local tools as a transitional entry point. Add paths incrementally as needed.

| Path | Responsibility | Dependency rule |
| --- | --- | --- |
| `apps/demo/` | Public static website and transitional standalone local recognition tools | Public build runs without Studio, Python, PostgreSQL or a research API client |
| `apps/studio/` | Guided private experiment workspace, results and integrated recognition | Typed FastAPI client; server ML runs in Python workers, live recognition in isolated browser workers only |
| `services/api/` | FastAPI routes, validation, queries, job submission and progress streams | May enqueue work. Never runs training or imports worker code |
| `services/worker/` | Python jobs for extraction, training, evaluation and export | Claims durable jobs. Imports neither FastAPI routes nor UI code |
| `packages/contracts/` | Cross-process schemas, generated types and public parity fixtures | Generated clients must not pull in server frameworks, storage or ML runtimes |
| `packages/storage/` | Shared Python database operations and one `migrations/` history | API and worker may import it. It imports neither service |
| `tests/` | Archive, documentation and cross-component tests | Keep component-specific tests with the owner |
| `tools/` and `docs/` | Maintenance scripts, decisions, setup and benchmark evidence | Keep reusable product logic inside its owning package |

Organize by capability within each component. Keep an implementation local until another
consumer needs it. Share through a small public interface with tests. Avoid cross-app imports,
cycles, catch-all `utils/` directories and runtime dependencies on a sibling checkout.

**Check new paths before porting.** The root ignore rules match nested directories including
`feedback/`, `runs/`, `models/`, `sweeps/` and `artifacts/`. Use descriptive source names such as
`corrections/` or `runExplorer/`. Check suspicious paths with `git check-ignore -v -- <path>` and
confirm intended files appear in the staged diff. Keep the data exclusions intact.

## Browser demo

Keep related code together under `apps/demo/src/`. Use these boundaries when adapting the
[pinned SignLab web app](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web).

| Directory | Owns |
| --- | --- |
| `app/` | Routes, accessible controls and rendering of session state |
| `camera/` | Permission, track ownership, video frame callbacks and source timestamps |
| `live/` | Recognition session lifecycle, event orchestration and stale-result checks |
| `landmarks/` | MediaPipe worker, messages, client, tracking and bounded frame scheduling |
| `inference/` | Feature transforms, detector algorithms, ONNX worker, decision policy and typed client |
| `modelBundle/` | Manifest validation, file hashes, staging, verified cache and rollback |
| `network/` | Bounded reads of approved static assets during setup |
| `performance/` | Opt-in timing events, validation and aggregate browser metrics |
| `accuracy/` | Guided sign and no-sign trials, scoring, and aggregate local summaries |
| `corrections/` | Explicitly opted-in local feedback, isolated from recognition |

Keep each worker with its protocol, client, implementation and tests. For example, a change
to desktop gesture boundaries belongs in `inference/desktopEvents.ts` and its adjacent tests.
All selectable models share this detector. Keep `candidateEvents.ts` for historical replay.
Exercise its effect on consecutive gestures in `live/liveRecognitionSession.test.ts`. The React
view subscribes to session transitions. Algorithms must be testable without a camera or DOM.

### Protect timing and detection

- Require explicit camera start. Stop tracks, cancel callbacks, release images and shut down workers
  on stop, navigation or partial startup failure. Make cleanup repeatable. Ignore old session replies.
- Run MediaPipe and ONNX in separate workers. Carry frame IDs and source timestamps through
  delays. Keep media, processing and presentation clocks distinct. Align them before comparing
  elapsed times. Reset detector state on a source change.
- Bound landmark work to one active frame and one replaceable pending frame. Transfer ownership,
  close displaced bitmaps and count every loss, including frames lost during classification.
  A gap beyond the detector contract must not silently join two gestures.
- Keep raw frames and per-frame landmarks out of React state. Publish decisions immediately.
  Limit diagnostic renders to four per second. Keep HTTP, telemetry, base64 encoding and storage
  writes out of the recognition loop. Never transmit camera data or inference requests in the recognition loop. Explicit private recording or result registration must be separate, authorized and opt-in; the public site never uploads camera data.
- Follow [the performance protocol](docs/reference/performance.md) for budgets, hardware and replay.
  Report frame gaps, time from gesture end to visible result, misses, duplicates and false
  activations under load. Compare the same input with and without training running.
  Treat the budgets as proposed release gates. Use synthetic fixtures to check runtime parity.
  Real detection quality requires approved, annotated sessions.

### Model setup and verification

Preserve the pinned npm lockfile and tool versions in [the demo](apps/demo/README.md).
Audit upstream imports of policies, feature plans, task locks, reports and fixtures outside
`apps/web/`. Bring over only reviewed dependencies with provenance and license notices. Keep
demo-only resources in the app.
Move genuinely shared definitions to contracts when the second consumer arrives.

Stage only reviewed desktop exports and the hand tracker on loopback. Verify file sizes and hashes
against the tracked catalog before activation. Fail closed on corruption. Show preview only when
assets are missing. Never substitute a previous SignLab model. Keep model files outside Git and
release outputs. Keep historical bundle verification, cache and rollback tests independent.

Prove the real workers run with the API stopped. Test camera lifecycle with a synthetic camera and
run the pinned synthetic event through inference. Check outbound traffic and the release contents.
Run `npm run --silent benchmark:reference` from `apps/demo` for cold and warm measurements.
Keep timing opt-in and export only the aggregate fields in `benchmark/report.mjs`.
Keep the public build independent of Studio and the backend. Share tested recognition capabilities through narrow packages, not cross-app imports. Preserve the local launcher until the integrated replacement and rollback are verified.

## Studio, services and contracts

- **Studio** — Use `src/app/` for routing, `src/api/` for transport and
  `src/features/{runExplorer,comparison,sweepEditor,training}/` for feature-owned views, hooks
  and tests. Fetch paginated summaries first. Load expensive panels on demand, cancel obsolete
  requests and bound logs. A refresh or reconnect must never resubmit a job. Register each stage output and its lineage in PostgreSQL through the API; use opaque artifact IDs for managed private storage. Training and independent evaluation run as durable worker jobs. Imports/exports are optional, not a required next-stage handoff.
- **API** — Use `src/signlab_api/` with thin routers and named use cases. Bind locally by default,
  restrict origins, validate input and authorize writes. Resolve opaque artifact IDs within
  approved roots. Return stable error codes and safe details. Stream persisted progress by
  cursor with a polling fallback.
- **Worker** — Use `src/signlab_worker/` with a runner and separate stage modules. Start with one
  heavy job and bounded native threads. Store jobs, attempts and events in PostgreSQL. Use
  idempotent submission, expiring leases, attempt tokens and bounded retries. Check cancellation
  and verify outputs before recording success. Never silently fall back to inline work.
- **Contracts** — Own HTTP request and response models in the API and generate the Studio client
  from OpenAPI. For shared jobs, events and bundle metadata, define versioned Pydantic models in
  `packages/contracts/` and generate JSON Schema and TypeScript. Preserve imported wire formats
  and digest rules. Keep browser-only worker protocols beside their workers. Regenerate derived
  files from their source and test compatibility in each consumer. Version breaking changes.

For example, a new run metric starts in evaluation, crosses a versioned result contract, and
appears in the API and Studio with a test for missing historical values. The demo stays unchanged
unless the metric affects a live decision.

## Coding conventions

- Use UTF-8, LF, a final newline and spaces. Target 100 columns for code. Let the formatter handle
  wrapping. Preserve generated files and avoid formatting unrelated lines.
- **TypeScript** — Use two spaces, Prettier, double quotes, trailing commas and type-aware ESLint
  with React Hooks rules. Enable strict mode and `noUncheckedIndexedAccess`. Use `PascalCase` for
  components and classes, `camelCase` for functions and ordinary modules, `useX` for hooks and
  `*.worker.ts` for worker entry points. Prefer named exports and type-only imports. Validate
  `unknown` inputs. Use readonly discriminated unions for worker messages with protocol versions,
  session and request IDs.
- **React** — Keep components focused on presentation and interaction. Put external resource
  lifetimes in hooks or session objects. Derive display values from state. Use semantic controls,
  visible keyboard focus and accessible status messages without per-frame announcements.
- **Python** — Use four spaces, `snake_case` modules and functions, `PascalCase` classes and
  `UPPER_SNAKE_CASE` constants. Annotate function boundaries. Use Ruff and strict mypy for new
  services. Keep routes and CLI entry points thin. Catch specific exceptions, preserve causes
  and clean up resources with context managers.
- Use explicit units such as `captureTimeUs` and `duration_ms`. Explain non-obvious timing,
  ownership and compatibility constraints in comments. Keep thresholds in versioned policy files.
- Pin toolchains and commit lockfiles. Use npm for browser builds and uv for new Python services.
  Keep ML dependencies worker-only on the server. Preserve the archive tools' Python 3.10+
  standard-library interface.

## Experiments and storage policy

Keep `experiments.html`, `legacy/runs.js` and the [archive provenance](NOTICE.md) reproducible.
Treat all 464 records as read-only development evidence. Preserve both record and source run IDs,
including failures and the historical running row. Never enqueue archived work. Follow the
[migration plan](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md) for private artifact resolution and restore tests.

- **Git** — Track source, model definitions, versioned preprocessing settings, schemas, migrations,
  lockfiles, tests and small synthetic fixtures. Review selected aggregate benchmarks, evaluation
  reports and model cards for privacy, provenance and licensing before committing them. Exclude
  generated builds, downloaded dependencies and database files.
- **PostgreSQL** — In the workspace, record each versioned dataset, extraction, preprocessing and evaluation output, job, along with each job's status, run ID, configuration,
  dataset and grouped split versions, feature plan, label order, seed, code revision, environment,
  metrics and artifact IDs with content hashes.
- **Private storage** — Start with approved local directories. Resolve stable artifact IDs through
  the storage layer so the files can move later. Keep datasets, recordings, extracted landmarks,
  individual feedback, weights, checkpoints, run and sweep outputs, raw logs and database backups
  private. Keep sensitive data, credentials and machine-specific paths out of Git, issues, logs
  and CI artifacts.

Test signer and session separation. Reject incompatible shapes such as legacy 30 × 126 versus
candidate 64 × 126. Distinguish inactivity, other motion and abstention. Limit claims to the five
target gestures. Review accuracy and distribution rights separately before promoting a model.

## Verification and handoff

Run the baseline checks from the repository root. They require no camera, network or private assets.

```sh
python -B -m unittest discover -s tests -v
python -B tools/experiments.py
git diff --check
git diff --cached --check
```

The archive should report 464 runs, including 457 succeeded, six failed and one marked running.

Add checks with the component that introduces them. Record actual commands in its README.

| Change | Evidence to provide once that component exists |
| --- | --- |
| Web app | Locked npm install, format, lint, typecheck, adjacent `*.test.ts` and `*.test.tsx` with Vitest and Testing Library, production build and Playwright checks in `browser/` |
| Recognition | Deterministic replay, worker lifecycle, network isolation and bundle failure tests. Put the harness in `benchmark/` and publish sanitized summaries only |
| Python service | Locked uv environment, Ruff, mypy and pytest in `tests/test_*.py` inside each service. Exercise database migrations, retries and crash recovery against PostgreSQL where relevant |
| Shared format | Regenerate, check for drift and compare Python and browser results on identical versioned fixtures, including malformed inputs |

Use a focused branch for implementation work. Link the issue in the pull request. Include the
behavior change, commands and observed results, failure cases, and any checks still unverified.
Update the owning docs when a boundary or contract changes. Follow [Where docs
belong](#where-docs-belong). Close a story only when its acceptance criteria have evidence.

### Where docs belong

Give each page one job and add it to the [documentation index](docs/README.md).

| Folder | Holds |
| --- | --- |
| `docs/tutorials/` | Lessons that work from start to finish on generated data |
| `docs/how-to/` | Steps for one task |
| `docs/reference/` | Limits, formats, routes and commands to look up |
| `docs/explanation/` | Reasons behind the design |
| `docs/research/` | The PopSign pilot plan, until [#136](https://github.com/peterbucci/signlab-platform/issues/136) is decided |

Study protocols, results and dated records go in [signlab-research](https://github.com/peterbucci/signlab-research). Fix links there, but
leave the findings as written. State a limit once, on the page that owns it.

Keep the root and app READMEs short. Link to a guide instead of repeating its steps.
`tests/test_docs.py` checks local links and heading anchors.
