# Set up a development checkout

Install both apps and both Python packages. The commands are for PowerShell 7. To run only the private
Studio stack, follow the [stack guide](run-the-private-stack.md) instead. It needs just Python and Docker.

## Clone the repository

```powershell
git clone https://github.com/peterbucci/signlab-platform.git
Set-Location signlab-platform
```

Use a short path, and keep private stores and older repositories outside it.

## Start a change in an existing checkout

1. Check `git status`, `git worktree list`, `git branch -vv` and `git stash list`. Save any outstanding
   work first.
2. Switch to a clean `main`. Run `git fetch origin` and `git merge --ff-only origin/main`. Stop if they
   have diverged.
3. Create one issue branch with `git switch -c <type>/<issue>-<topic>`.
4. Push with `git push -u origin HEAD` and open a focused PR.

## Install the tools and dependencies

Use Node **24.20.0**, npm **11.19.0**, uv **0.12.6** and CPython **3.12** (checked with **3.12.14**).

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

`npm ci` replaces that app's `node_modules`. On Linux, install Chromium with
`npx playwright install --with-deps chromium` and see the [workflow](../../.github/workflows/demo.yml) for
other libraries.

## Get the public landmark tasks

Extraction and local recognition need two public MediaPipe files, pinned in the
[task lock](../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json). From the repository root,
this downloads the missing ones, checks size and SHA-256 and never replaces an existing file.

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
