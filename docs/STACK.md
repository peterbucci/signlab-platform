# Private Studio development stack

From the repository root, with Python 3.10+ and a running Docker engine with Compose v2
(Linux containers, `up --wait` support), run

```sh
python tools/studio.py
```

The first build needs network access for base images and locked packages. Open
[Studio](http://127.0.0.1:5180/) for feature plans and comparison results. Check
[API readiness](http://127.0.0.1:8000/health) for `{"api":"ok","postgres":"ok"}`.
Stop any existing dev server on those two ports first. The launcher waits for all five
health checks and returns with the containers running.

- Open [Experiments](http://127.0.0.1:5180/#experiments) for [dataset review and extraction](INTAKE.md). No sources are scanned by startup.
- Studio serves its production build. Pair [Jobs & lineage](MONITOR.md) with
  `python tools/studio.py pair` in an interactive terminal. Existing views still read local plans and reviewed
  aggregates. The Local recognition link opens a separate tab on port 4176. Run that tool
  separately. #87 owns integration into Studio.
- The owner container applies [catalog migrations and verified imports](CATALOG.md) before
  the API starts. Readiness requires the expected migration version through a reader login.
  PostgreSQL stays private to Compose and stores metadata on a named volume.
- One worker polls once per second with a maximum of one active task, one CPU, one native
  thread per configured library, 768 MiB and 128 processes/threads. Its health check requires
  a recent successful exchange. The locked intake group adds CPU extraction. Training and camera runtimes stay outside this image.
- The separate [training worker](TRAIN.md) consumes one fit or [evaluation](STUDIO_EVALUATION.md) at a time on one CPU with
  3 GiB and 128 processes/threads. It uses the existing results volume, without the
  intake mount or MediaPipe. The first build also downloads the locked TensorFlow wheel.
- The launcher keeps database credentials and a catalog token in a local user profile outside
  Git. Each launch rotates the synthetic service token. No dotenv file, host
  mounts, credentials in client code or private artifacts are required. Avoid publishing
  Compose configuration or container environment dumps. This is a trusted local developer
  stack. Keep the loopback bindings and never point it at a research database.

Run `python tools/studio.py down` to stop this development project. Starting again retains
the catalog, queued jobs and synthetic output volume. For port conflicts or failed health checks,
inspect `docker compose ls` and the container status in Docker Desktop. Correct the cause
and run the launcher again. Replaying the same submission key returns the job ID.

## Verify CLI and queue parity

```sh
python tools/studio.py check
```

This command uses a unique temporary Compose project and random loopback ports. It builds
the worker and runs the CLI before starting any other component. It then verifies Studio,
database readiness, the API image dependency boundary, authenticated submission and status,
and an exact match between the CLI and queue outputs. It also checks two archive imports,
authorization, synthetic lineage, restart and restoration to a fresh database. Only the
temporary check project and its own test volumes are removed.

The versioned [fixture](../packages/contracts/synthetic/manifest.json) contains 2–64 signed
integer samples in the range −1000 to 1000. Both paths compute adjacent differences.
The expected output is `{"format":"signlab-deltas/1","deltas":[6,-4,0,1]}`.
Invalid CLI input returns exit 2 and a JSON error on stderr. Both paths accept at most 4096
bytes. API writes require a fixed Content-Length. Completion checks the result length against
the submitted sample count.

Use the [durable job protocol](JOBS.md) for submission, status and cancellation. The
worker claims leased jobs over HTTP. Only successful, verified receipts enter the catalog.
See [OpenAPI](http://127.0.0.1:8000/openapi.json) while running.

## Build or run independently

From the root, choose one command group. See the [baseline](DEVELOPMENT.md) for pinned
Node, npm and Python setup. Run `npm ci` in each selected app before using its npm commands.

| Component | Commands |
| --- | --- |
| Static public website | `npm --prefix apps/demo run build` then `npm --prefix apps/demo run dev` (5173) |
| Local recognition tools | `npm --prefix apps/demo run demo` (4176, preview without verified assets) |
| Studio alone | `npm --prefix apps/studio run build` or `npm --prefix apps/studio run dev` (5180) |
| Studio image | `docker build -f apps/studio/Dockerfile -t signlab-studio .` |
| API image | `docker build -f services/api/Dockerfile -t signlab-api .` |
| Isolated API checks | `docker build --target test -f services/api/Dockerfile .` |
| Synthetic worker image | `docker build -f services/worker/Dockerfile -t signlab-worker .` |
| CLI with networking disabled | `docker run --rm --network none signlab-worker --manifest manifest.json` |

For a native standalone CLI, use Python 3.12 and uv 0.12.6. In PowerShell from the root
use a separate disposable environment so the installed training extras stay intact.

```powershell
$env:UV_PROJECT_ENVIRONMENT = Join-Path $env:TEMP "signlab-synthetic-venv"
$env:PYTHONPATH = "$PWD/services/worker/src;$PWD/packages/contracts/src"
uv run --project services/worker --locked --only-group synthetic python -m signlab_worker.runner --manifest packages/contracts/synthetic/manifest.json
```

Use a fresh shell for other service commands. For the native API, from `services/api`
run `uv sync --locked` and `uv run --locked pytest -q`. Set `PYTHONPATH` to `src`,
`../../packages/contracts/src` and `../../packages/storage/src` separated by the platform path separator. Run
`uv run --locked uvicorn signlab_api.app:create_app --factory` on loopback. Health returns
503 until a migrated PostgreSQL database is configured through libpq environment variables.
Catalog reads need `SIGNLAB_CATALOG_TOKEN`. Operator routes need `SIGNLAB_JOBS_TOKEN`
and queue exchanges need `SIGNLAB_TOKEN`. Configure `SIGNLAB_DISPATCH_PASSWORD` for
the restricted dispatch login. The API requires read-only access to the same dedicated
synthetic `SIGNLAB_RESULTS` directory the worker writes. For a separate consumer use the worker
environment above with `--consume` in place of `--manifest ...`, a matching token and
`SIGNLAB_API=http://127.0.0.1:8000`.

Regenerate schemas and types with `python -m signlab_contracts.generate` in the full
[worker environment](../services/worker/README.md) with contracts on the Python path.
Worker pytest checks generated files, both execution paths and malformed inputs.
Run each app's `npm run test:browser` after its build with Playwright Chromium installed.
The public checks include offline camera preview and inspect released routes and assets.
The Studio build rejects bundled recognition runtimes and its browser test verifies the link.

## Handoff

The [catalog](CATALOG.md) persists attempts and ordered [job events](JOBS.md). [Studio monitoring](MONITOR.md) adds cursor replay, SSE and polling.

## Windows checks

Run the [generated experiment](STUDIO_EVALUATION.md) from the Docker Desktop user's
regular PowerShell window. The [post-merge Linux run](https://github.com/peterbucci/signlab-platform/actions/runs/51376468518/job/158734662494)
verified the development launcher, all five health checks and the isolated browser
pipeline. On Windows the restricted verification process had a low-integrity token.
The Linux engine pipe was visible but `docker info` returned access denied before
any application code ran. Compose configuration resolved successfully. That evidence
alone cannot determine whether your regular session can reach the engine.

| Symptom | Next check |
| --- | --- |
| `docker info --format '{{.OSType}} {{.ServerVersion}}'` prints Linux and a version | The engine is accessible in this terminal. Continue with the launcher. |
| Access denied in regular PowerShell too | Check the signed-in Docker Desktop user, `docker context show` and the selected Linux engine. Resolve Docker access first. Do not change permissions or reset Docker as a diagnostic. |
| Engine offline or pipe absent | Start Docker Desktop and wait for the Linux engine. Recheck the server before running Python. |
| Port in use or the editor loads without jobs | Check for another server on 5180 or 8000. Stop only your conflicting dev server. Verify the Compose containers and API health separately. |
| Existing catalog without its credentials | Stop. Restore the matching private profile at `%LOCALAPPDATA%\SignLab\studio-dev.json` from your authorized backup. Do not recreate the profile, remove volumes or post secrets. |

Keep `signlab-studio-dev_catalog-data` and `signlab-studio-dev_job-results`
together. The documented `down` command preserves both. The isolated `check`
command is a separate verification suite and is unnecessary for ordinary use.
