# Run the checks

Run these in an [installed checkout](set-up-development.md). Stop and look into any nonzero exit code.
Keep private paths, raw logs, recordings, predictions and checkpoints out of Git.

## Repository tools

From the root, with Python 3.10+, check the archive, session tools and documentation links.

```powershell
python -B tools/verify_archive.py
python -B -m unittest discover -s tests -v
```

## Both apps

Run these once in `apps/demo` and once in `apps/studio`. The build includes type checks.

```powershell
npm run format:check
npm run lint
npm test -- --maxWorkers=2
npm run build
npm run test:browser
```

## Demo only

From `apps/demo`, with Studio, the API, workers and database stopped. The last check needs the hand task
and at least one approved classifier.

```powershell
npm run test:staging
node benchmark/replay.mjs > $null
npm run test:presentation
npm run test:sessions
npm run test:local
```

The checks use generated video, never a real camera. To save screenshots at the smallest and largest
widths, run `node browser/presentation.mjs --evidence=<new-folder>` with a folder outside the checkout.

### Checks that need local models

Add one of these options after `npm run test:local --`. They check scoring and camera shutdown, not a
model's accuracy.

| Option | Covers |
| --- | --- |
| `--comparison-root="<export-directory>" --task-root="<task-directory>"` | Assets outside the default directories |
| `--canvas=chromium` | A canvas source. Also accepts `firefox` or `webkit`. |
| `--full-accuracy` | All 60 guided windows at normal speed |
| `--diagnostics` | The paired 30 FPS check of gesture review |
| `--full-accuracy --diagnostics` | A full automatic review session |
| `--manual` | Extra and missed gestures, pause and resume, both downloads and their replay |
| `--paired` | A guided session with a missed gesture, a blind review, an edit, download and discard |

To stress worker scheduling with the same assets, run `node browser/scheduling.mjs`.

### Run part of the demo suite

| Command | Covers |
| --- | --- |
| `npm test -- desktopPreprocessing` | Both preprocessing versions |
| `npm test -- boundary reviewInference ClipComparison Accuracy` | Gesture markers, failures, privacy and cleanup |
| `npm test -- pairedAnalysis RecognitionAnalysis reviewIdentity observationQuality` | Paired counts, exclusions and accessibility |
| `npm test -- diagnostic Replay desktopPreprocessing` | Replay of saved attempts |
| `npm test -- boundary Replay diagnosticExport` | Boundary rules and exports |
| `npm test -- src/performance/controlledReplay.test.ts src/performance/replayScoring.test.ts` | Scripted delays and event scoring |

`node benchmark/replay.mjs` prints the scripted delay report. It measures scheduling only.

## Python packages

First [get the public landmark tasks](set-up-development.md#get-the-public-landmark-tasks). Then use a
fresh shell from the root. Include the extraction extra every time you run the worker.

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

On Windows, keep `--capture=sys`. The default capture can crash MediaPipe with an invalid handle.
`SIGNLAB_REQUIRE_NATIVE=1` requires both tasks. Without it, tests that need them are skipped.

### Run part of the worker suite

From `services/worker` with the same Python path, choose one group.

| Command | Covers |
| --- | --- |
| `uv run --locked --extra extraction pytest -q -k feature` | Feature plans, caches and the frozen desktop tensors |
| `uv run --locked --extra extraction pytest -q tests/test_splits.py tests/test_normalization.py tests/test_popsign_training.py` | Splits, normalization and PopSign training |
| `uv run --locked --extra extraction pytest -q -k "extraction or popsign"` | Extraction |
| `uv run --locked --extra extraction pytest -q -s -k native_hands_and_pose` | The native MediaPipe tasks |
| `uv run --locked --extra extraction pytest -q tests/test_model_stage.py tests/test_prepare.py tests/test_registry.py tests/test_splits.py` | The worker side of the Studio stages |

### Check the API

From `services/api`, set `PYTHONPATH` to `src`, `../../packages/contracts/src` and
`../../packages/storage/src`, then run

```powershell
uv sync --locked
uv run --locked pytest -q
```

### Regenerate shared contracts

From the worker directory with the Python path above, run
`uv run --locked python -m signlab_contracts.generate`. Then run the
[Studio](../../apps/studio/README.md#checks) and [demo](#demo-only) checks.

## Private Studio stack

With Docker Compose v2 and Linux containers, run an isolated rehearsal from the root. It uses its own
project, credentials and generated data, and removes only its own test volumes. Your running stack is not
upgraded or changed.

```sh
python tools/studio.py check
```

It covers the catalog imports, job races and recovery, a dump and restore, an upgrade from an older
migration, events and the dataset stages. The assertions are the `catalog_*` files in
[tests](../../tests).

### Add the browser checks

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

This also needs Node 24, npm and Chromium. It runs the scripts in
[apps/studio/browser](../../apps/studio/browser) against the shipped Studio build. Set
`SIGNLAB_SCREENSHOTS` to an empty directory to keep the captures.

## Windows launcher

```powershell
python -B -m unittest discover -s tests
node --test desktop/transport.test.cjs
node --test desktop/camera.test.cjs
```

Then run Studio's build, tests and browser checks above. Packaging, installation, signing and updates
belong to [#143](https://github.com/peterbucci/signlab-platform/issues/143).
