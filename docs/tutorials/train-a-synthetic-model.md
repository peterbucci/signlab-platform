# Train your first model on synthetic data

In this tutorial you generate a small set of artificial hand movements, train three classifiers on
them and read the result. It needs no camera, Docker, private data or trained model.

## Before you start

Use Python 3.12 and uv 0.12.6 from `services/worker`. The first sync downloads TensorFlow and
the rest of the locked worker environment. In PowerShell, choose an access-controlled directory
outside Git and any source or archive trees. Use a fresh directory for each attempt.

## Generate inputs and train

```powershell
uv sync --locked
$root = Join-Path $env:LOCALAPPDATA ("SignLab\smoke-" + [guid]::NewGuid())
uv run --locked --directory src python -m signlab_worker.training example --plan v2 --output "$root\input"
foreach ($preset in "dense-459", "tcn-439", "lstm-417") {
    uv run --locked --directory src python -m signlab_worker.training train --manifest "$root\input\manifest.json" --plan v2 --split groups-1 --preset $preset --seed 42 --threads 1 --epochs 2 --output "$root\$preset"
    if ($LASTEXITCODE -ne 0) { throw "Training failed" }
}
Get-Content -Raw "$root\dense-459\run.json"
```

## Check the result

The last command prints the record for the Dense + Attention run. Look for `"status": "succeeded"`.
Each run directory also holds a private `best.keras` checkpoint.

The same module works on Linux and takes absolute paths. `--directory src` changes the working
directory, so use absolute input and output paths. The example writes 15 training clips and
five validation clips generated from a fixed seed. Scores on these artificial movements only
exercise the pipeline. For v1, use `--plan v1` in both commands with fresh directories.

## Next steps

- [Train with the worker](../how-to/train-with-the-worker.md) on a reviewed split
- [Build a feature batch](../how-to/build-feature-batches.md) that several classifiers can share
