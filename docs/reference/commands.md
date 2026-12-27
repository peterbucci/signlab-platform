# Local commands

Commands that start each application, and the settings they read. For the full private stack, see
the [stack guide](../how-to/run-the-private-stack.md).

## Entry points

After [setting up a checkout](../how-to/set-up-development.md), start each from the repository root
in its own shell. Use the printed loopback URL and stop each foreground command with Ctrl+C. Only
the visitor build belongs on a public static host.

| Command | Default URL | Smoke check |
| --- | --- | --- |
| `npm --prefix apps/demo run dev` | http://127.0.0.1:5173/ | Explore the illustrated Hello sequence, Research and About without a camera prompt. Vite can choose another free port. |
| `npm --prefix apps/demo run demo` | http://127.0.0.1:4176/ | Open Live Recognition, Evaluation and Record & Annotate. Expect Preview only with no verified classifier. Start capture only with consent. |
| `npm --prefix apps/studio run dev` | http://127.0.0.1:5180/ | Open Feature plans, Results and Landmark study. The port is strict. Unsaved edits live in the tab. |

## Local assets and settings

No credentials, environment file or database are needed. Leave `VITE_SIGNLAB_*` unset. The [camera
launcher](../how-to/enable-local-recognition.md) uses ignored `artifacts/comparison` and
`artifacts/mediapipe` by default. Optional `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT` select
approved directories. A missing hand task may trigger a pinned public download. Use an explicit
local task root for offline testing. The
[catalog](../../apps/demo/resources/comparison-models-v1.json) pins three original ONNX exports. A
missing optional export and a failed integrity check are different conditions. Never bypass the
integrity check. Keep the [candidate](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-protocol.md) and research checkpoints
separate. The offline catalog opens from [experiments.html](../../experiments.html).

## Command-line tools

The [storage CLI](../../packages/storage/README.md) indexes private files and verifies immutable
outputs. The [worker CLI](../../services/worker/README.md) runs extraction and offline experiments on
demand. Neither needs a daemon, the API or PostgreSQL. The private stack applies its own versioned
migrations. Do not start the historical prototype or apply its migrations to SignLab Platform.

The standalone launcher remains available through the acceptance and rollback gates in
[#87](https://github.com/peterbucci/signlab-platform/issues/87) and
[#114](https://github.com/peterbucci/signlab-platform/issues/114).

## Private stack services

`python tools/studio.py` accepts the actions below.

| Action | Effect |
| --- | --- |
| `up` (default) | Build and start the five services |
| `down` | Stop them and keep both volumes |
| `pair` | Print a five-minute code that connects a browser |
| `prepare-fixtures` | Offer the generated **Five signs development** dataset |
| `fixtures` | Offer generated raw and video inputs for extraction only |
| `tasks` | Download and verify the two MediaPipe task files |
| `intake` | Offer the reviewed folder in `SIGNLAB_INBOX` |
| `index VERSION_SHA256` | Add a verified storage version to the catalog |
| `check` | Run an isolated [stack check](../how-to/run-checks.md#private-studio-stack) |

- The owner container applies [catalog migrations and verified imports](catalog.md) before
  the API starts. Readiness requires the expected migration version through a reader login.
  PostgreSQL stays private to Compose and stores metadata on a named volume.
- One worker polls once per second with a maximum of one active task, one CPU, one native
  thread per configured library, 768 MiB and 128 processes/threads. Its health check requires
  a recent successful exchange. The locked intake group adds CPU extraction. Training and camera runtimes stay outside this image.
- The separate [training worker](studio-train.md) consumes one fit or [evaluation](studio-evaluate.md) at a time on one CPU with
  3 GiB and 128 processes/threads. It uses the existing results volume, without the
  intake mount or MediaPipe. The first build also downloads the locked TensorFlow wheel.
- The launcher keeps database credentials and a catalog token in a local user profile outside
  Git. Each launch rotates the synthetic service token. No dotenv file, host
  mounts, credentials in client code or private artifacts are required. Avoid publishing
  Compose configuration or container environment dumps. This is a trusted local developer
  stack. Keep the loopback bindings and never point it at a research database.

## Build or run each part

From the root, choose one command group. See the [baseline](../how-to/set-up-development.md) for pinned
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

Use a fresh shell for other service commands. For the native API, from `services/api` run `uv sync
--locked` and `uv run --locked pytest -q`. Set `PYTHONPATH` to `src`, `../../packages/contracts/src`
and `../../packages/storage/src` separated by the platform path separator. Run `uv run --locked
uvicorn signlab_api.app:create_app --factory` on loopback. Health returns 503 until a migrated
PostgreSQL database is configured through libpq environment variables. Catalog reads need
`SIGNLAB_CATALOG_TOKEN`. Operator routes need `SIGNLAB_JOBS_TOKEN` and queue exchanges need
`SIGNLAB_TOKEN`. Configure `SIGNLAB_DISPATCH_PASSWORD` for the restricted dispatch login. The API
requires read-only access to the same dedicated synthetic `SIGNLAB_RESULTS` directory the worker
writes. For a separate consumer use the worker environment above with `--consume` in place of
`--manifest ...`, a matching token and `SIGNLAB_API=http://127.0.0.1:8000`.

The Studio build rejects bundled recognition runtimes. While the API is running, see its
[OpenAPI page](http://127.0.0.1:8000/openapi.json).
