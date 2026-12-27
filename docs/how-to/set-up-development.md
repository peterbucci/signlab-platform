# Set up a development checkout

This guide installs both apps and both Python packages. The commands are for PowerShell. To run only
the private Studio stack, you need Python and Docker; follow the [stack guide](run-the-private-stack.md)
instead.

## Clone the repository

Keep one writable clone as the daily checkout. Keep historical repositories and private stores
separate. Use PowerShell 7 and a short path.

```powershell
git clone https://github.com/peterbucci/signlab-platform.git
Set-Location signlab-platform
```

To reproduce the revision audited on 2026-12-22, follow the
[stabilization record](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-stabilization.md#check-out-this-baseline).

## Start a change in an existing checkout

1. Inspect `git status`, `git worktree list`, `git branch -vv` and `git stash list`. Preserve
   outstanding work first.
2. Switch to a clean `main`. Run `git fetch origin` and `git merge --ff-only origin/main`. Stop on
   divergence.
3. Create one issue branch with `git switch -c <type>/<issue>-<topic>`.
4. Push with `git push -u origin HEAD` and open a focused PR. Merges and retirement stay subject
   to review.

## Install the tools and dependencies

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
On Linux see the [workflow](../../.github/workflows/demo.yml) for runtime libraries and
`npx playwright install --with-deps chromium`. Reinstall from locks if an existing virtual
environment is incomplete. A directory named `.venv` alone does not establish readiness.

## Get the public landmark tasks

Native extraction and local recognition need two public MediaPipe files.

The [task lock](../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json) pins them. From
the repository root, the following downloads only missing public files, checks size and SHA-256
and refuses to replace an existing file. Never put research weights in a public release.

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

## Next steps

- [Start an application](../reference/commands.md)
- [Run the checks](run-checks.md)
