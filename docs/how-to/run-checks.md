# Run the checks

Run these in an [installed checkout](set-up-development.md). Stop and investigate any
nonzero exit code. Do not treat missing native dependencies, skipped cases or synthetic
predictions as device qualification. Keep private paths, raw logs, recordings, predictions and
checkpoints out of Git.

## Repository tools

From the root, with Python 3.10+, check the archive, session tools and documentation links. No
private inputs are needed.

```powershell
python -B tools/verify_archive.py
python -B -m unittest discover -s tests -v
```

## Both apps

Run these once in `apps/demo` and once in `apps/studio`.

```powershell
npm run format:check
npm run lint
npm test -- --maxWorkers=2
npm run build
npm run test:browser
```

The build includes type checks. The demo build also verifies static assets and private feature
exclusion.

## Demo only

From `apps/demo`, run the additional checks below. The last one requires the verified hand task
and at least one approved local classifier.

```powershell
npm run test:staging
node benchmark/replay.mjs > $null
npm run test:presentation
npm run test:sessions
npm run test:local
```

`test:staging` also checks the device grader with invented data. Run these checks with Studio, the
API, job workers and database stopped. The browser tests use Playwright Chromium and a generated
camera.

- **Staging and build** check that the visitor output excludes private code and assets. The negative
  tests include a synthetic forbidden file.
- **Browser** visits all six built routes, goes offline, tries touch playback, checks the old
  example bookmark and attempts direct links to local tools. Expect no camera requests, workers or
  unexpected network calls. A separate local preview checks permission denial, retry, stop and
  navigation.
- **Record & Annotate** uses synthetic video and a simulated folder picker. It also runs the Python
  3.10+ audit on a short, deliberately incomplete sample.

The presentation check uses a generated camera and an empty model directory. It exercises keyboard
order, focus, reduced motion, contrast and layout at 320, 568, 768 and 1,280 CSS pixels. It also
checks desktop reflow at the equivalent of 200% zoom. To save synthetic screenshots at the smallest
and largest widths, run `node browser/presentation.mjs --evidence=<new-folder>` with a new directory
outside the checkout. This command never selects a physical camera.

### Checks that need local models

`test:local` starts a temporary server and exercises tamper rejection, worker cleanup and network
isolation. MediaPipe processes generated frames. A synthetic landmark sweep checks the live detector,
each installed model, its displayed score and the comparison output. Assess real gesture accuracy and
latency separately using the [performance protocol](../reference/performance.md).

Add one of these options after `npm run test:local --`.

| Option | Covers |
| --- | --- |
| `--comparison-root="<export-directory>" --task-root="<task-directory>"` | Assets outside the default directories |
| `--canvas=chromium` | A canvas source |
| `--full-accuracy` | All 60 guided windows at normal speed with the same synthetic motion for every sign |
| `--diagnostics` | The paired 30 FPS check of gesture review |
| `--full-accuracy --diagnostics` | A full automatic review session |
| `--manual` | Two gestures in one prompt, a miss in the next, pause and resume, navigation and both private downloads, then replay of those downloads |
| `--paired` | A synthetic guided session with a missed gesture, a first blind save after camera shutdown, an exploratory edit, download and discard |

These checks verify scoring and camera shutdown. They cannot determine a model's live accuracy. The
`--manual` check requires identical labels and confidence values for the original ten-frame sweep
before and after camera shutdown, compares each installed model's labels and scores during replay and
requires zero requests through discard.

### Run part of the demo suite

| Command | Covers |
| --- | --- |
| `npm test -- desktopPreprocessing` | Both preprocessing versions against the same synthetic fixtures |
| `npm test -- boundary reviewInference ClipComparison Accuracy` | Synthetic marker, failure, privacy and cleanup cases |
| `npm test -- pairedAnalysis RecognitionAnalysis reviewIdentity observationQuality` | Known counts, exclusion, privacy and accessibility |
| `npm test -- diagnostic Replay desktopPreprocessing` | Synthetic replay inputs, including v2 feature parity without v2 weights |
| `npm test -- boundary Replay diagnosticExport` | Interrupted and consecutive gestures, incomplete windows, controls, parity failures and aggregate privacy |
| `npm test -- src/performance/controlledReplay.test.ts src/performance/replayScoring.test.ts` | Expected outcomes of the scripted delay replay |

### Replay scripted delays

`node benchmark/replay.mjs` prints a JSON report. It uses no camera, media files or model weights.

Each of the 19 historical reference trials goes through the landmark queue, reference detector,
decision policy and session. A virtual clock delivers scripted hand landmarks and completion times.
Fixed scores derived from hand position stand in for the neural network. Compare each trial with its
unloaded counterpart on the identical media timeline. This measures scheduling effects only. The
separate browser benchmark exercises vision and rendering.

### Stress worker scheduling

With the same local assets in the default directories or set through `SIGNLAB_COMPARISON_ROOT` and
`SIGNLAB_TASK_ROOT`, run `node browser/scheduling.mjs`. This Chromium check uses the real workers
with synthetic pixels and controlled timestamps. It repeats 24 callbacks at 30 FPS, first idle and
then toggling the React mirror control on every callback. Holding each initial worker reply for a
burst of six inputs forces eight processed and sixteen replaced frames per pass. The check also
stops with both slots full, restarts and delivers a stale reply. Worker time excludes the injected
delay. The transport estimate includes it. Use these counts to verify scheduling only.

## Python packages

First [get the public landmark tasks](set-up-development.md#get-the-public-landmark-tasks).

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
a native MediaPipe invalid-handle exception in the 2026-12-22 audit. For a focused diagnostic use
`uv run --locked --extra extraction pytest -q -s -k native_hands_and_pose` in the worker.

### Run part of the worker suite

From `services/worker` with the same Python path, choose one group. All of them use synthetic
inputs.

| Command | Covers |
| --- | --- |
| `uv run --locked --extra extraction pytest -q -k feature` | Feature plans, caches and the frozen desktop tensors |
| `uv run --locked --extra extraction pytest -q -k comparison` | Classifier comparison and its refusal paths |
| `uv run --locked --extra extraction pytest -q -k landmark` | Landmark comparison |
| `uv run --locked --extra extraction pytest -q -k cross` | Model and landmark comparison |
| `uv run --locked --extra extraction pytest -q tests/test_splits.py tests/test_normalization.py tests/test_popsign_training.py` | Splits, normalization and PopSign training |
| `uv run --locked --extra extraction pytest -q -k "extraction or popsign"` | Extraction |

The full suite builds all three desktop graphs, checks their layers, trains each twice on synthetic
inputs and compares the histories and safely reloaded predictions. It also exercises both feature
plans, invalid inputs, split leakage, uneven batches, cancellation and existing outputs.

Set `SIGNLAB_REQUIRE_NATIVE=1` to require both pinned tasks. Without them the synthetic
tracker tests still exercise crossings, swaps, missing pose, reappearance, time resets,
permission failures, cache invalidation and atomic retries.

### Check the API

From `services/api`, set `PYTHONPATH` to `src`, `../../packages/contracts/src` and
`../../packages/storage/src`, then run

```powershell
uv sync --locked
uv run --locked pytest -q
```

For the worker side of the Studio stages, use the same paths from `services/worker` and run

```powershell
uv run --locked --extra extraction pytest -q tests/test_model_stage.py tests/test_prepare.py tests/test_registry.py tests/test_splits.py
```

### Regenerate shared contracts

From the worker directory with the Python path above, run `uv run --locked python -m
signlab_contracts.generate`. The [Studio tests](../../apps/studio/README.md#checks) check the
cross-language layouts and the [demo checks](#demo-only) check the frozen desktop tensors.

## Private Studio stack

With Docker Compose v2 and Linux containers, run an isolated rehearsal from the root. It creates a
unique project, fresh test credentials and generated bytes outside the development volume, and
removes only its own test volumes. It does not upgrade your project.

```sh
python tools/studio.py check
```

It builds the worker and runs the command-line tool before starting anything else, then checks that the
queue produces exactly the same output. The versioned
[fixture](../../packages/contracts/synthetic/manifest.json) becomes
`{"format":"signlab-deltas/1","deltas":[6,-4,0,1]}`. It also covers the areas below.

- **Catalog.** Two imports, all 464 archive identities and fingerprints, no scheduled work, reader
  isolation, pagination, invalid remapping, unavailable and changed bytes, approval and immutable
  pins. It adds a lineage fixture, two evaluation scopes and two camera sessions.
- **Jobs.** The [isolated exercise](../../tests/catalog_jobs.py) races duplicate submissions and two
  consumers, exits a process with a partial file, waits for actual expiry, retries and races
  completions. It tests cancellation, failed attempts, cross-attempt substitution, catalog access,
  all five synthetic contracts and restart with pending work. Two seed-specific synthetic runs are
  included.
- **Restore.** It dumps the database, recreates the containers, restores into a new database and
  [compares every application table](../../tests/catalog_restore.py) and the ordered lifecycle. It also
  rehearses an upgrade from migration 011. No research directory is mounted or backed up.
- **Events.** [Database checks](../../tests/catalog_monitor.py) race and interrupt work, verify
  independent API processes, saturate retention, test bearer boundaries and exercise cursor
  recovery.
- **Dataset.** [Raw version cardinality](../../tests/catalog_intake.sql). A test-only consumer injects one
  missing read on raw clip three. The retry verifies seven cached results and registers the remaining
  clip.

### Add the browser checks

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

This also needs Node 24, npm and Chromium. It installs the locked Studio test dependencies in a
temporary folder and uses an installed `google-chrome` or downloads Playwright Chromium. GitHub
Actions enables it automatically. Set `SIGNLAB_SCREENSHOTS` to an empty output directory to keep
the generated captures.

- [Monitoring](../../apps/studio/browser/monitor.mjs) uses the shipped Studio build, including browser
  offline mode, reloads, API restart, forced polling and returning after completion. Its evidence
  contains only generated synthetic identifiers, counters, transition times and receipt digests.
- [Datasets and extraction](../../apps/studio/browser/intake.mjs) registers generated raw and video inputs, then
  cancels and retries a real MediaPipe job.
- [Prepare](../../apps/studio/browser/prepare.mjs) pauses a job for a reload, API restart and cancellation, or
  raises a write interruption. [Database assertions](../../tests/catalog_prepare.sql) check publication,
  exclusion, lineage, cache identity and the absence of downstream jobs.
- [Model](../../apps/studio/browser/model.mjs) checks a preview-only input, stale and duplicate submissions,
  immutable copies, all seven architectures, invalid edits, historical incompatibility, accessibility and
  390/320 pixel layouts. A [test-only bridge](../../tests/catalog_model.py) passes the saved settings to the
  worker, which checks each seed without loading Keras or TensorFlow.
- [Evaluation](../../apps/studio/browser/evaluate.mjs) crashes, cancels and fails scoring jobs, then compares a
  duplicate that changes only the seed, with [database assertions](../../tests/catalog_score.sql).
- [Training](../../apps/studio/browser/train.mjs) exercises actual fits, disconnection, a crash after
  epoch four, lease expiry, cancellation, a missing mount, an API restart and a fresh-process
  reload of registered checkpoints, with [database assertions](../../tests/catalog_train.sql).

## Windows launcher

```powershell
python -B -m unittest discover -s tests
node --test desktop/transport.test.cjs
node --test desktop/camera.test.cjs
```

Then run Studio's build, tests and browser checks above. These checks do not qualify an installed
desktop. [#143](https://github.com/peterbucci/signlab-platform/issues/143) owns final offline
packaging, clean-machine installation, signing, updates and release verification.
