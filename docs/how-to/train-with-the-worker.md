# Train with the worker

These commands run fits directly on one CPU, without Studio or Docker. For a first run on generated
data, follow the [synthetic tutorial](../tutorials/train-a-synthetic-model.md). Use Python 3.12
and uv 0.12.6 from `services/worker`.

## Verify all seven architectures

Choose a fresh private output outside Git. No downloads of recordings or pretrained models are required.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$check = Join-Path $env:LOCALAPPDATA ("SignLab\architectures-" + [guid]::NewGuid())
uv run --locked python -m signlab_worker.training verify-architectures --output $check
Get-Content "$check\run.json" -Raw | ConvertFrom-Json | Select-Object status, scope, train_count, validation_count
```

The [verification command](../../services/worker/src/signlab_worker/training/verification.py)
audits one deterministic synthetic split, publishes one version through the feature cache
and runs a single optimizer step on 15 examples per model with seed 42. It verifies changed
weights, reloads each checkpoint in safe mode, checks the graph summary and tests five
validation clips. Only a summary remains. The temporary features, checkpoints and exports
are discarded. See [end-to-end tests](../../services/worker/tests/test_architecture_runs.py).

## Freeze a development split

Run `compare --audit-only` on the reviewed projection before training. The
[PopSign example](#prepare-popsign-clips)
uses the same process as explicit-session imports. Keep the signed-off SHA-256 from
`protocol.json` under `audit.receipt_sha256` separately from the files. The older
`split_sha256` field covers source assignments only. All receipts and protocols stay private.

- Preserve a globally stable parent `recording_id` across crops, detector variants,
  re-extractions, the #75 primary-hand route, hand imports and feature plans. Distinct
  clips need distinct artifact IDs. Resolve signer aliases before review. Reusing a
  parent with conflicting provenance or group membership invalidates the whole audit.
- Put known non-training sources in the optional root `reservations` array of the reviewed
  source manifest. Each row has `role` (`detector-tuning`, `confirmation`, `sealed` or
  `quarantine`), `signer_id`, `session_id`, `recording_id` and `sha256` of the reserved
  artifact, or the diagnostic for confirmation. Use explicit groups for these rows.
  No labels, results or file paths are accepted here. The audit checks all declared links
  before excluding short clips and opens only development samples. Quarantined feedback
  cannot enter a fit or qualification. The worker offers no final-test reader or release switch.
  Missing reservations provide no evidence of separation from records outside this review.
- Inspect `inputs/split.json` for opaque clip and parent IDs, licensed versus participant
  origin, partition counts, exclusions, grouping rule and unknown session count. Use
  validation alone for model selection. Never derive a session ID from a PopSign clip.
  Each arm must pass `SplitReceipt.require_arm` on the ordered source projection before
  transforming it. Keep these same eligible rows across each comparison in #66, #99,
  #76 and #100. If coverage changes, review a new shared subset and refit every arm.
  A digest detects edits after review. It cannot establish identity or permission.
- Desktop v1 and v2 scale each clip independently. For a future plan that fits dataset
  statistics, [normalize_training](../../services/worker/src/signlab_worker/training/normalization.py) uses
  only training frames for the mean and scale. Reuse those values on validation and
  bind the private statistics digest to the dataset version.

## Prepare PopSign clips

This turns the approved PopSign selection into training inputs. The clips come from
[PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Only hand observations enter training.

From the repository root, set `$root` to the reviewed private PopSign root and `$study` to a new
private directory outside Git. Confirm the selection version before passing its digest.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
$selection = Get-Content -Raw "$root\selected.receipt"
$worker = @("run", "--project", "services/worker", "--locked", "python", "-m")
uv @worker signlab_worker.training.popsign --root $root --approved-training-selection $selection --output "$study\input"
$compare = @("compare", "--manifest", "$study\input\manifest.json", "--split", "popsign-signer-v1")
uv @worker signlab_worker.training @compare --output "$study\audit" --audit-only
```

The command reads the train and validation clips only and never opens a test stream. The audit
checks signer and clip overlap, file digests and identical observations. Review the split receipt
and save its digest separately before any fit.

```powershell
$receipt = "$study\audit\inputs\split.json"
$pin = (Get-Content -Raw "$study\audit\protocol.json" | ConvertFrom-Json).audit.receipt_sha256
uv @worker signlab_worker.training @compare --receipt $receipt --split-sha256 $pin --output "$study\paired"
```

## Train a desktop recipe

For one approved v2 fit, set `$source` to the directory containing the observations,
`$audit` to the audit output and `$pin` to the saved receipt digest. From `services/worker`
use absolute paths, the approved `$split` ID and a fresh output directory.

```powershell
uv run --locked --directory src python -m signlab_worker.training train --manifest "$audit\inputs\v2.json" --artifacts $source --receipt "$audit\inputs\split.json" --split-sha256 $pin --plan v2 --split $split --preset dense-459 --seed 42 --output $out
```

For an approved storage registry, invoke [`train`](../../services/worker/src/signlab_worker/training/runner.py)
in a **fresh** job process with validated `Settings`, the private projection path, an output
directory, a verified `receipt`, a cancellation callback and a `read(artifact_id) -> bytes` function. The caller
can verify the landmark kind, permitted use and size in the registry and call its verified
reader directly. This avoids copying or renaming the original files. The CLI invokes this same
function. No fitted statistics or cached tensors are needed for these per-clip transforms.

## Train a versioned preset on a cached batch

Follow the [synthetic feature walkthrough](build-feature-batches.md) to create `$root`, `$source`,
`$pin` and `$job`. Use a separate output for every fit. The worker accepts a published v2
cache and a verified split. Changing the model leaves the feature version untouched.

```powershell
$batch = uv run --locked python -m signlab_worker.features build @job | ConvertFrom-Json
uv run --locked python -m signlab_worker.training train-cached --manifest $source --split groups-1 --receipt "$root\audit\inputs\split.json" --split-sha256 $pin --store "$root\store" --dataset-version $batch.version --preset cnn-transformer-v1 --seed 42 --epochs 1 --output "$root\cnn"
```

To change supported dimensions, replace `--preset` with `--architecture` and a private settings
file. See [architecture settings](../reference/classifiers.md#architecture-settings).

A successful fit saves private `best.keras` and `run.json`. See the
[worker README](../../services/worker/README.md#outputs-and-verification) before reusing either file.
