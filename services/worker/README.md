# Desktop training worker

For the lightweight synthetic CLI and queue consumer, see the [independent stack guide](../../docs/STACK.md).
The `synthetic` dependency group needs only the shared validation runtime. Use a separate
environment for it to preserve the full research environment described below.

Train a fresh **five-sign** classifier from raw, single-hand XYZ observations. Run one job in
one local CPU process. The worker uses the [shared desktop features](../../packages/contracts/desktop/README.md)
and versioned Keras graphs. No camera, original checkout, model download, database, web server or
UI is required. The resulting weights stay private and never change the browser catalog.

## Preview and reuse features

Use the [feature plan guide](../../docs/FEATURE_PLANS.md) to edit a recipe in Studio, preview
an authorized clip and cache the reviewed split for reuse across classifiers. The guide includes
a synthetic round trip and the worker interface for consuming a verified batch.

## Verify seven classifier families

The [architecture guide](../../docs/ARCHITECTURES.md) covers training on a verified v2 cache,
the layer and parameter summaries, the Mamba recurrence and CPU export checks. Run
`verify-architectures` for a synthetic test of all seven families or `train-cached` for one
fresh fit. Both use the Python path in the guide. The original `train` and `compare`
commands below keep the three desktop recipes.

For the matched development study, follow the [comparison commands](../../docs/research/classifiers-protocol.md)
to freeze inputs, fit all 21 cells and verify [aggregate results](../../docs/research/classifiers-results.md).
Use `uv run --locked pytest -q -k comparison` to exercise the refusal paths without private data.

The [landmark study](../../docs/research/landmarks-protocol.md) keeps the selected Dense + Attention
architecture fixed and changes the features. It checks synchronized coverage before fitting,
preserves the common split and reports missing inputs separately on the full cohort.
Run `uv run --locked pytest -q -k landmark` for the synthetic checks.

The [model and landmark comparison](../../docs/research/classifiers-by-inputs-protocol.md#repeat-the-comparison)
refits three classifiers on each of the three supported inputs. Each seed and family
uses a batch of three isolated processes. See the [paired results](../../docs/research/classifiers-by-inputs-results.md).
Run `uv run --locked pytest -q -k cross` for the synthetic checks.

## Extract synchronized hands and pose

See the [video extraction guide](../../docs/EXTRACTION.md) for the read-only inventory,
a five-video synthetic example, the sample and full commands, and private stream reuse.
Use `uv sync --locked --extra extraction` and `uv run --locked --extra extraction pytest -q -k extraction`
from this directory. Pre-extracted single-hand inputs still follow the training path below.

## Try a synthetic run

Use Python 3.12 and uv 0.12.6 from `services/worker`. The first sync downloads TensorFlow and
the rest of the locked worker environment. In PowerShell, choose an access-controlled directory
outside Git and any source or archive trees. Use a fresh directory for each attempt.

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

The same module works on Linux and takes absolute paths. `--directory src` changes the working
directory, so use absolute input and output paths. The example writes 15 training clips and
five validation clips generated from a fixed seed. Scores on these artificial movements only
exercise the pipeline. For v1, use `--plan v1` in both commands with fresh directories.

## Reviewed recipes

The [migration inventory](../../docs/records/migration.md) identifies the original desktop revision
`0e630168727e0d526a1f040ce912db26c1cefc72`. Reviewed the builder, optimizer, callbacks and
fit loop in `src/core/training/pipeline.py` (Git blob `22bd47dd1dcec88936babb64da7bcca13e02864b`),
seed handling in `frontends/modeler/sweeps/runner.py` (blob `de343439c5cde2d959f085040bdaf6eb8434bb04`),
the three archived settings, and the layer configurations and connections in the corresponding
private checkpoint metadata. This is a fresh implementation. No historical code directory,
weights, run output, or training data is distributed with the worker.

| Preset | Archive record | Historical seed | Effective graph | Parameters |
| --- | --- | ---: | --- | ---: |
| `dense-459` | `run-000459` | 42 | Two 128-unit GELU layers with LayerNorm (epsilon 1e-5), attention | 34,054 |
| `tcn-439` | `run-000439` | 44 | Four causal 128-channel ReLU convolutions, width 3, dilations 1/2/4/8, LayerNorm, residuals on blocks 2–4, temporal mean | 198,021 |
| `lstm-417` | `run-000417` | 44 | Two forward 128-unit LSTMs with input and post-layer dropout 0.2, attention | 262,918 |

The original dense model's registry name was `mamba`. Its builder used dense layers and its
`rms` option used ordinary LayerNorm. The TCN generated the missing fourth dilation. Attention
uses scalar tanh scores, a time-axis softmax and a weighted sum over frames. A native Keras
sum replaces the historical custom reduction to allow safe loading. Each graph consumes
30 × 126 features and ends in five softmax probabilities.

The presets fix Adam at 0.0003, sparse categorical cross-entropy, shuffled batches of 32,
no clipping and no weight decay. Only the old AdamW branch applied the recorded decay.
Supply a seed in [0, 2³² − 1]. The default budget is 30 epochs, adjustable down to one.
The earliest epoch with maximum validation accuracy wins. Stop after eight consecutive
epochs without improvement. Training explicitly shuffles indices using a seeded NumPy
generator and processes bounded batches, including the final partial batch.

The original training loop used an ungrouped split and smoothed before selecting frames.
This worker requires an explicit development split and interpolates before smoothing for
both v1-live and v2. Historical training used TensorFlow 2.20 and Keras 3.13.0. The current
lockfile controls the new runtime. Do not expect identical historical weights or treat
these runs as evidence for a gain from wrist centering. That comparison belongs to
[the paired experiment](../../docs/research/centering-protocol.md). Run `compare --audit-only` to check
eligibility and freeze the protocol. Run `compare` with a new output directory for all nine
matched pairs and optional independent replay. If a reviewed session arrives later,
use [signlab_worker.centering_replay](../../docs/research/centering-protocol.md#replay-a-completed-validation-study)
to verify and score the saved checkpoints without repeating the fits.

## Input boundary

Create a private [reviewed source manifest](../../docs/research/centering-protocol.md#prepare-a-development-run-with-explicit-session-ids)
from an approved dataset. The audit produces one [input manifest](src/signlab_worker/training/inputs.py)
per feature plan in the format below. Only the exact generated fixture can train without a receipt.
Only use observations cleared for training. Exclude sealed labels and records **before**
producing the projection. The worker checks the supplied metadata. Permission and signer
identity must be verified upstream.

| Field | Required value |
| --- | --- |
| `format`, `purpose` | `signlab-desktop-training/1`, `development` |
| `dataset_id`, `split_id` | Immutable dataset and split identifiers. Pass the same split ID to `--split` |
| `plan` | `signlab-desktop-preprocessing/1` for v1 or `signlab-desktop-preprocessing/2` for v2 |
| `label_order` | `["hello", "no", "please", "thank you", "yes"]` in that order. Map a verified `thank_you` alias before building this projection |
| `samples` | Ordered array with `artifact_id`, lowercase file `sha256`, `label`, `partition` (`train` or `validation`), `signer_id`, `session_id`, `recording_id` per clip |

Use pseudonymous, globally scoped group IDs, including the parent recording ID. IDs are
1–128 ASCII letters, numbers, underscores or hyphens, beginning with a letter or number.
Each partition needs all five signs. Signers, sessions and parent recordings cannot overlap.
The worker rejects unknown fields, test partitions, duplicate IDs, duplicate file hashes and
byte-identical observations with different NPY encodings. Limits are 8 MB per manifest,
10,000 samples and 2 MiB per artifact.

The [PopSign development projection](../../docs/research/centering-protocol.md#reproduce-the-popsign-development-comparison)
has a distinct review format (`signlab-centering-popsign/1`) and training format
(`signlab-desktop-popsign/1`). Its `popsign-signer-v1` split groups every clip from a
verified provider signer together. Session IDs must remain null. Original source clips
keep their recording IDs. Other imports and independent replay require explicit sessions.

The audit reads one `<artifact_id>.npy` next to the source manifest, with no
links. Supply NPY v1/v2, float32, (N, 21, 3), unmirrored image XYZ, at least ten observations
in capture order. Input hashes are checked before preprocessing. Cached features, object arrays,
padding and implicit splits are unsupported. Keep the input manifest, raw sources and split
version immutable. A new plan needs its own projection, even when raw clips stay the same.

## Freeze a development split

Run `compare --audit-only` on the reviewed projection before training. The
[PopSign example](../../docs/research/centering-protocol.md#reproduce-the-popsign-development-comparison)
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
  statistics, [normalize_training](src/signlab_worker/training/normalization.py) uses
  only training frames for the mean and scale. Reuse those values on validation and
  bind the private statistics digest to the dataset version.

For one approved v2 fit, set `$source` to the directory containing the observations,
`$audit` to the audit output and `$pin` to the saved receipt digest. From `services/worker`
use absolute paths, the approved `$split` ID and a fresh output directory.

```powershell
uv run --locked --directory src python -m signlab_worker.training train --manifest "$audit\inputs\v2.json" --artifacts $source --receipt "$audit\inputs\split.json" --split-sha256 $pin --plan v2 --split $split --preset dense-459 --seed 42 --output $out
```

For an approved storage registry, invoke [`train`](src/signlab_worker/training/runner.py)
in a **fresh** job process with validated `Settings`, the private projection path, an output
directory, a verified `receipt`, a cancellation callback and a `read(artifact_id) -> bytes` function. The caller
can verify the landmark kind, permitted use and size in the registry and call its verified
reader directly. This avoids copying or renaming the original files. The CLI invokes this same
function. No fitted statistics or cached tensors are needed for these per-clip transforms.

## Outputs and verification

Use `--threads 1` (default) through `4` for native math and TensorFlow intra-op parallelism.
Inter-op parallelism is one. These limits do not cap the total OS thread count or reserve CPU
for the camera. The worker isolates Keras defaults and enables deterministic CPU operations.
Ctrl+C or the job cancellation callback requests a stop between clips, batches or epochs.
A running native operation must finish before cancellation can take effect.

The worker reserves a new directory, atomically updates `run.json` after each epoch and
stages the best checkpoint privately. It reloads the checkpoint in safe mode and compares
predictions on up to 32 validation examples, then checks first-maximum accuracy over the
entire validation split before publishing `best.keras`. Per-clip predictions and timings in
the run record are private. Accept only
`status = succeeded` and verify the recorded checkpoint hash before reuse. Failed or cancelled
attempts have a separate terminal record. A hard kill can leave an incomplete attempt.
Never reuse that directory. Keep the entire directory private.

The record contains the manifest digest, plan identity, worker source and lockfile hashes,
environment, label order, settings, split, dataset ID, counts, epoch metrics, elapsed time
and selected checkpoint metadata. Compare metrics and predictions within absolute tolerance
1e-6 on the same runtime and hardware. Serialization timestamps can change checkpoint bytes.

```sh
uv sync --locked
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src tests
uv run --locked pytest -q tests/test_splits.py tests/test_normalization.py tests/test_popsign_training.py
uv run --locked pytest -q
```

The suite builds all three graphs, checks their layers, trains each twice on synthetic inputs
and compares the histories and safely reloaded predictions. It also exercises both feature
plans, invalid inputs, split leakage, uneven batches, cancellation and existing outputs.
