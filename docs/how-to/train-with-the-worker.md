# Train with the worker

Run fits directly on one CPU, without Studio or Docker. For a first run, follow the
[synthetic tutorial](../tutorials/train-a-synthetic-model.md). Use Python 3.12 and uv 0.12.6 from
`services/worker`.

## Verify all seven architectures

This runs one optimizer step per model on generated data and checks that each one saves and reloads. Only
a summary is kept.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$check = Join-Path $env:LOCALAPPDATA ("SignLab\architectures-" + [guid]::NewGuid())
uv run --locked python -m signlab_worker.training verify-architectures --output $check
Get-Content "$check\run.json" -Raw | ConvertFrom-Json | Select-Object status, scope, train_count, validation_count
```

## Freeze a development split

Run `compare --audit-only` on the reviewed projection before you train, as in the
[PopSign example](#prepare-popsign-clips). Save the SHA-256 in `protocol.json` under
`audit.receipt_sha256` separately from the files. Keep receipts and protocols private.

- **Stable IDs.** Keep the same `recording_id` for one source across crops, re-extractions, imports and
  plans. Give each clip its own artifact ID and merge signer aliases first. Conflicts invalidate the audit.
- **Reservations.** List known non-training sources in the manifest's `reservations` array. Each row has a
  `role` (`detector-tuning`, `confirmation`, `sealed` or `quarantine`), `signer_id`, `session_id`,
  `recording_id` and the `sha256` of the artifact, or of the
  diagnostic for `confirmation`. The audit cannot detect overlap you leave out.
- **Review.** Check `inputs/split.json` for the counts, exclusions, grouping rule and unknown sessions.
  Never derive a session ID from a PopSign clip.
- **Comparisons.** Select models on validation only and use the same clips in every arm. Each arm must pass
  `SplitReceipt.require_arm`. If coverage changes, review a new shared subset and refit every arm.
- **Fitted statistics.** If a plan needs them, compute the mean and scale from training frames only with
  [normalize_training](../../services/worker/src/signlab_worker/training/normalization.py).

A digest shows that files changed after review. It does not prove identity or permission.

## Prepare PopSign clips

This turns the approved [PopSign selection](extract-landmarks.md#process-popsign-without-keeping-the-videos)
into training inputs, using hands only. From the repository root, set `$root` to the reviewed PopSign root
and `$study` to a new private folder. Confirm the selection version before you use it.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
$selection = Get-Content -Raw "$root\selected.receipt"
$worker = @("run", "--project", "services/worker", "--locked", "python", "-m")
uv @worker signlab_worker.training.popsign --root $root --approved-training-selection $selection --output "$study\input"
$compare = @("compare", "--manifest", "$study\input\manifest.json", "--split", "popsign-signer-v1")
uv @worker signlab_worker.training @compare --output "$study\audit" --audit-only
```

It reads the training and validation clips only. Review the split receipt and save its digest separately
before any fit.

```powershell
$receipt = "$study\audit\inputs\split.json"
$pin = (Get-Content -Raw "$study\audit\protocol.json" | ConvertFrom-Json).audit.receipt_sha256
uv @worker signlab_worker.training @compare --receipt $receipt --split-sha256 $pin --output "$study\paired"
```

## Train a desktop recipe

For one approved v2 fit, set `$source` to the observations folder, `$audit` to the audit output, `$pin` to
the saved digest, `$split` to the approved split ID and `$out` to a new folder. Use absolute paths.

```powershell
uv run --locked --directory src python -m signlab_worker.training train --manifest "$audit\inputs\v2.json" --artifacts $source --receipt "$audit\inputs\split.json" --split-sha256 $pin --plan v2 --split $split --preset dense-459 --seed 42 --output $out
```

To read from a storage registry instead, call
[`train`](../../services/worker/src/signlab_worker/training/runner.py) in a **fresh** process with validated
`Settings`, the projection path, an output folder, a verified `receipt`, a cancellation callback and a
`read(artifact_id) -> bytes` function.

## Train a versioned preset on a cached batch

Follow the [feature walkthrough](build-feature-batches.md) to create `$root`, `$source`, `$pin` and `$job`.
Use a separate output for every fit.

```powershell
$batch = uv run --locked python -m signlab_worker.features build @job | ConvertFrom-Json
uv run --locked python -m signlab_worker.training train-cached --manifest $source --split groups-1 --receipt "$root\audit\inputs\split.json" --split-sha256 $pin --store "$root\store" --dataset-version $batch.version --preset cnn-transformer-v1 --seed 42 --epochs 1 --output "$root\cnn"
```

To change dimensions, replace `--preset` with `--architecture` and a private settings file. See
[architecture settings](../reference/classifiers.md#architecture-settings).

A successful fit saves `best.keras` and `run.json`. See
[worker outputs](../../services/worker/README.md#outputs-and-verification) before you reuse either file.
