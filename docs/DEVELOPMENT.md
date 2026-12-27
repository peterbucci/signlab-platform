# SignLab development baseline

For current development see [private stack startup](STACK.md) and [catalog recovery](CATALOG.md).
The pinned #108 revision below remains a historical reproduction target.

Verified 2026-12-22 on Windows x64 at [main after #106](https://github.com/peterbucci/signlab-platform/commit/90457967da7f5c5c6401055a1442b69a3aa4b18e).
See the [stabilization report](records/2026-12-22-stabilization.md) for evidence, unresolved work and recovery.

## One checkout

Keep one writable clone of `peterbucci/signlab-platform` as the daily checkout. Keep historical
repositories and private stores separate. For a new checkout, use PowerShell 7 and a short path.

```powershell
git clone https://github.com/peterbucci/signlab-platform.git
Set-Location signlab-platform
git switch --detach 90457967da7f5c5c6401055a1442b69a3aa4b18e
git status --short --branch
git rev-parse 'HEAD^{tree}'
```

Expect tree `90d6cdc3cbbdb9ab32ae7daf63096725ca09523a`. The detached revision is for
reproduction. In an existing checkout inspect `git status`, `git worktree list`, `git branch -vv`
and `git stash list` before switching. Preserve outstanding work first. For new development
switch to clean `main`, run `git fetch origin` and `git merge --ff-only origin/main`, then create
one issue branch with `git switch -c <type>/<issue>-<topic>`. Stop on divergence. Push with
`git push -u origin HEAD` and open a focused PR. Keep merges and retirement subject to review.

## Tools and installation

Use Node **24.20.0**, npm **11.19.0**, uv **0.12.6** and CPython **3.12**
(verified with **3.12.14** for both Python packages). The standalone archive reader needs only
Python 3.10+. Check the active shell before installation. Each app has its own npm lockfile,
each Python project its own uv lockfile. Use the public registries or a complete trusted cache.

```powershell
node --version
npm --version
uv --version
uv python install 3.12.14
python --version
python -B -m unittest discover -s tests
python -B tools/experiments.py
foreach ($app in 'demo','studio') {
    Push-Location "apps/$app"
    npm ci
    if ($LASTEXITCODE) { throw "Install failed in $app" }
    npx playwright install chromium
    if ($LASTEXITCODE) { throw "Chromium unavailable in $app" }
    Pop-Location
}
Push-Location packages/storage
uv sync --locked --python 3.12.14
Pop-Location
Push-Location services/worker
uv sync --locked --python 3.12.14 --extra extraction
Pop-Location
```

Run clean installs in a fresh checkout. `npm ci` replaces that app's dependency directory.
On Linux see the [workflow](../.github/workflows/demo.yml) for runtime libraries and
`npx playwright install --with-deps chromium`. Reinstall from locks if an existing virtual
environment is incomplete. A directory named `.venv` alone does not establish readiness.

## Run the three current entry points

Start each from the repository root in its own shell. Use the printed loopback URL and stop
each foreground command with Ctrl+C. Only the visitor build belongs on a public static host.

| Command | Default URL | Smoke check |
| --- | --- | --- |
| `npm --prefix apps/demo run dev` | http://127.0.0.1:5173/ | Explore the illustrated Hello sequence, Research and About without a camera prompt. Vite can choose another free port. |
| `npm --prefix apps/demo run demo` | http://127.0.0.1:4176/ | Open Live Recognition, Evaluation and Record & Annotate. Expect Preview only with no verified classifier. Start capture only with consent. |
| `npm --prefix apps/studio run dev` | http://127.0.0.1:5180/ | Open Feature plans, Results and Landmark study. The port is strict. Unsaved edits live in the tab. The Models × inputs grid is available from #107 on main starting at f4d3bc9. |

No credentials, environment file or database are needed. Leave `VITE_SIGNLAB_*` unset.
The [camera launcher](../apps/demo/README.md) uses ignored `artifacts/comparison` and
`artifacts/mediapipe` by default. Optional `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT`
select approved directories. A missing hand task may trigger a pinned public download.
Use an explicit local task root for offline testing. The [catalog](../apps/demo/resources/comparison-models-v1.json)
pins three original ONNX exports. A missing optional export and a failed integrity check are
different conditions. Never bypass the integrity check. Keep the [candidate](research/centering-protocol.md)
and research checkpoints separate. The offline catalog opens from [experiments.html](../experiments.html).

The [storage CLI](../packages/storage/README.md) indexes private files and verifies immutable
outputs. The [worker CLI](../services/worker/README.md) runs extraction and offline experiments
on demand. Neither requires a daemon. The #18 development API and PostgreSQL health check
are separate from these CLIs. The private stack applies its own versioned migrations. Do not start the historical prototype
or apply its migrations to SignLab Platform. The [two-product plan](https://github.com/peterbucci/signlab-platform/pull/115)
keeps the visitor website independent and ultimately integrates private tools into Studio.
The standalone launcher remains available through the #87 and #114 acceptance and rollback gates.

## Repeat the checks

Run in the installed checkout. Stop and investigate any nonzero exit code. For both apps
run these commands once per app, starting in `apps/demo` and then in `apps/studio`.

```powershell
npm run format:check
npm run lint
npm test -- --maxWorkers=2
npm run build
npm run test:browser
```

The build includes type checks. The demo build also verifies static assets and private feature
exclusion. From `apps/demo` run the additional checks below. The last one requires the
verified hand task and at least one approved local classifier.

```powershell
npm run test:staging
node benchmark/replay.mjs > $null
npm run test:presentation
npm run test:sessions
npm run test:local
```

For native extraction tests, stage both public tasks using the
[task lock](../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json). From the root,
the following downloads only missing public files, checks size and SHA-256 and refuses to
replace an existing file. Never put research weights in a public release.

```powershell
$lock = Get-Content packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json -Raw | ConvertFrom-Json
$dir = New-Item -ItemType Directory -Force artifacts/mediapipe
foreach ($task in $lock.tasks) {
    if ($task.filename -notin 'hand_landmarker.task','pose_landmarker_lite.task') { throw "Unexpected task" }
    $dest = Join-Path $dir.FullName $task.filename
    $file = $dest
    if (!(Test-Path -LiteralPath $dest)) {
        if ($task.source_url -notlike 'https://storage.googleapis.com/mediapipe-models/*') { throw "Unexpected source" }
        $file = Join-Path $dir.FullName ([guid]::NewGuid().ToString())
        Invoke-WebRequest -Uri $task.source_url -OutFile $file -MaximumRedirection 0
    }
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
    if ("sha256:$hash" -ne $task.sha256 -or (Get-Item $file).Length -ne $task.size_bytes) {
        throw "Task verification failed"
    }
    if ($file -ne $dest) { [IO.File]::Move($file, $dest) }
}
```

From the root, use a fresh shell for the following checks. Scope `PYTHONPATH` and
`SIGNLAB_REQUIRE_NATIVE` to this shell. Include the extraction extra on every worker invocation.

```powershell
Push-Location packages/storage
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src tests
uv run --locked pytest -q -rs
Pop-Location
Push-Location services/worker
$env:PYTHONPATH = @('src','../../packages/storage/src','../../packages/contracts/src') |
    ForEach-Object { (Resolve-Path $_).Path } | Join-String -Separator ([IO.Path]::PathSeparator)
$env:SIGNLAB_REQUIRE_NATIVE = '1'
uv run --locked --extra extraction python -m signlab_worker.extraction --help
uv run --locked --extra extraction python -m signlab_worker.training --help
uv run --locked --extra extraction ruff check --config pyproject.toml src tests ../../packages/contracts/src
uv run --locked --extra extraction ruff format --check --config pyproject.toml src tests ../../packages/contracts/src
uv run --locked --extra extraction mypy src tests ../../packages/contracts/src
uv run --locked --extra extraction pytest -q -rs --capture=sys
Pop-Location
git diff --check
git diff --cached --check
git status --short --branch
```

Use Python-level output capture on Windows. Default pytest file descriptor capture triggered
a native MediaPipe invalid-handle exception in this audit. For a focused diagnostic use
`uv run --locked --extra extraction pytest -q -s -k native_hands_and_pose` in the worker.
Do not treat missing native dependencies, skipped cases or synthetic predictions as device
qualification. Keep private paths, raw logs, recordings, predictions and checkpoints out of Git.
