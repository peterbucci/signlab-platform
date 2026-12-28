# Local commands

Commands that start each part of SignLab, and the settings they read. Run them from the repository root
after [setting up a checkout](../how-to/set-up-development.md).

## Applications

Stop each with Ctrl+C.

| Command | URL | What to expect |
| --- | --- | --- |
| `npm --prefix apps/demo run dev` | http://127.0.0.1:5173/, or the next free port | The public site, with no camera prompt |
| `npm --prefix apps/demo run demo` | http://127.0.0.1:4176/ | The camera tools. **Preview only** without a verified model. |
| `npm --prefix apps/studio run dev` | http://127.0.0.1:5180/ | Feature plans and study results, without jobs. Unsaved edits live in the tab. |

Replace `run dev` with `run build` to build the site or Studio. Only the site build belongs on a public
host. The offline archive opens from [experiments.html](../../experiments.html).

## Settings

No credentials or environment file are needed. Leave `VITE_SIGNLAB_*` unset.

| Setting | Meaning |
| --- | --- |
| `SIGNLAB_COMPARISON_ROOT` | Folder with the approved ONNX exports. Default `artifacts/comparison`. |
| `SIGNLAB_TASK_ROOT` | Folder with the MediaPipe tasks. Default `artifacts/mediapipe`. Set it for offline testing, because a missing hand task may be downloaded. |

The camera tools accept only the exports pinned in the
[model list](../../apps/demo/resources/comparison-models-v1.json). Never bypass a failed integrity check.
See [Turn on local recognition](../how-to/enable-local-recognition.md).

## Private stack services

Run `python tools/studio.py` with one of these actions. See the
[stack guide](../how-to/run-the-private-stack.md).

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

| Service | Limits |
| --- | --- |
| `worker` | One job at a time, one CPU, 768 MiB, 128 processes and threads. Checks for work once a second. |
| `trainer` | One fit or evaluation at a time, one CPU, 3 GiB, 128 processes and threads. No access to the intake folder. |

Keep the services on loopback, and never point them at a research database. Do not publish the Compose
configuration or container settings.

## Run one part

| Part | Command |
| --- | --- |
| Studio image | `docker build -f apps/studio/Dockerfile -t signlab-studio .` |
| API image | `docker build -f services/api/Dockerfile -t signlab-api .` |
| Isolated API checks | `docker build --target test -f services/api/Dockerfile .` |
| Synthetic worker image | `docker build -f services/worker/Dockerfile -t signlab-worker .` |
| Worker with networking off | `docker run --rm --network none signlab-worker --manifest manifest.json` |

To run the synthetic worker without Docker, use a separate environment so your training packages stay
installed.

```powershell
$env:UV_PROJECT_ENVIRONMENT = Join-Path $env:TEMP "signlab-synthetic-venv"
$env:PYTHONPATH = "$PWD/services/worker/src;$PWD/packages/contracts/src"
uv run --project services/worker --locked --only-group synthetic python -m signlab_worker.runner --manifest packages/contracts/synthetic/manifest.json
```

To make it consume jobs, replace `--manifest ...` with `--consume` and set `SIGNLAB_TOKEN`,
`SIGNLAB_API=http://127.0.0.1:8000` and the same `SIGNLAB_RESULTS` folder the API reads.

To run the API without Docker, use `uv sync --locked` in `services/api`, set the
[Python path](../how-to/run-checks.md#check-the-api) and run
`uv run --locked uvicorn signlab_api.app:create_app --factory`. Health returns 503 until a migrated
PostgreSQL database is set through the libpq variables.

| API setting | Used for |
| --- | --- |
| `SIGNLAB_CATALOG_TOKEN` | Catalog reads |
| `SIGNLAB_JOBS_TOKEN` | Operator routes |
| `SIGNLAB_TOKEN` | Worker queue exchanges |
| `SIGNLAB_DISPATCH_PASSWORD` | The restricted dispatch login |
| `SIGNLAB_RESULTS` | Read-only access to the folder the worker writes |
