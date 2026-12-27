# Does the best classifier change when it sees the wrist move?

[Study #100](https://github.com/peterbucci/signlab-platform/issues/100) crosses the
[three shortlisted classifiers](classifiers-results.md) with all three usable
[landmark plans](landmarks-results.md). The #76 rule selected A-body for its lower median
model time. We explicitly include A-image as a third plan before fitting because it tied
on matched accuracy, needs no pose tracker and covers the whole validation set.

See the [measured results](classifiers-by-inputs-results.md) for rankings, errors and browser candidates.

## Frozen design

- Test whether wrist paths improve Please recall within each family, whether measuring
  motion relative to the shoulders beats the image path and whether model rankings change.
- Fit Dense + Attention, selective Mamba and CNN + Transformer on each of A (hand only),
  A-image and A-body. Use the same [#24 feature recipes](../reference/feature-plans.md), ordered #25
  signer split, 30 time points, missingness flag and train-only normalization as
  [#76](landmarks-protocol.md). Change only the first layer's input width from 126 to 131
  when adding either path. The cache digest pins the exact extracted inputs and split.
- Keep the isolated source boundaries, without a live detector. Use the shared 2,475
  training and 693 validation clips for every comparison. Also count results on all 694
  validation clips. A missing stream counts as a miss, outside the five predicted classes.
  Keep the provider test split and qualification data sealed.
- Start fresh weights for each of seeds 42, 43 and 44, paired by training order.
  Use Adam at 0.0003, batches of 32, sparse categorical cross-entropy, at most 30 epochs
  and patience eight. Reload the first peak by matched validation accuracy. No tuning
  between combinations. Fit the three plans together per family and seed in independent
  CPU processes with two compute threads each and a 900-second limit per fit.
- Compare every pair of classifiers on each plan and each pair of plans within a
  classifier. Compare all cells to Dense A for nomination. The four additional pairs
  that change both axes cannot attribute differences to either change alone.
- Report per-seed variability, paired corrections and regressions, confusion, coverage,
  saved checkpoint bytes, peak process memory, fit and process costs, and warmed
  single-clip model times. Shared-host timings exclude tracking and preprocessing.
  Missing, invalid or failed jobs block selection. Retain receipts and interrupted folders.

## Decision for #77

Keep Dense A as the single-hand fallback. A challenger needs at least one percentage
point of matched gain over Dense A, two seed wins, no full-set accuracy loss and at most
two points of recall loss on each sign in both sets. Compare unrounded counts.
Among qualifying models within 0.25 points of the best qualifying matched mean, favor
fewer tracking streams, then fewer parameters, lower median model time and cell ID.
Nominate at most one challenger. This prioritizes tracking and model cost over the small
timing differences used in the fixed-architecture study. No live default changes here.

## Graph decision

Defer ST-GCN. A supports a 21-joint hand graph with wrist-to-finger chains, consecutive
finger joints and edges linking each joint across adjacent time points. The extra wrist
paths are global channels with a shared validity bit. A-body uses shoulders as anchors
and does not supply an articulated skeleton. Arms and a stable second hand failed
[coverage](landmarks-results.md#which-inputs-were-available). The current registry lacks
a verified graph encoder and a contract for mapping joint and temporal masks through
resampling. Adding either a new skeleton or extra visibility signals would change the
comparison. A future hand-only graph should first match A's exact channels, examples
and temporal sampling against a non-graph control.

## Frozen identifiers

- #76 cache SHA-256 `5d174ba4588fcacd7fd12ac11f94c548bcbb179a82c98aaa1990acac2c01178f`
- Matched membership SHA-256 `1c9c0b397ab14868230907b853e3a1935f00cb526540c719ff1dc943d51a77d7`
- Study protocol SHA-256 `ca7c629061e1e8139403d8b0c4fccd425f950724e6b4778ad8aa79224b1f3769`

## Repeat the comparison

Use Python 3.12 with the worker lockfile. From `services/worker`, point
`SIGNLAB_DEV_MANIFEST` to the original approved #66 development manifest and
`SIGNLAB_LANDMARK_CACHE` to the #76 study directory. If necessary, recreate that
cache with the [landmark build step](landmarks-protocol.md#repeat-locally). No earlier
fit, checkpoint or prediction file is required. Reuse only the original approved
split and inputs. The operator can check the published cache hash before freezing.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$study = Join-Path $env:LOCALAPPDATA ("SignLab\cross-" + [guid]::NewGuid())
$job = @("--study", $study, "--cache", $env:SIGNLAB_LANDMARK_CACHE, "--manifest", $env:SIGNLAB_DEV_MANIFEST)
$pin = uv run --locked python -m signlab_worker.cross_study freeze @job
if ($LASTEXITCODE -ne 0) { throw "Freeze failed" }
Get-Content "$study\protocol.json" -Raw
```

Save the printed protocol digest separately. The environment and source versions are
part of it. To resume, restore the same `$job` and `$pin`. A changed input, edited
protocol or incompatible environment blocks reuse.

```powershell
uv run --locked python -m signlab_worker.cross_study run @job --protocol-sha256 $pin
if ($LASTEXITCODE -ne 0) { throw "Incomplete grid" }
uv run --locked python -m signlab_worker.cross_study report @job --protocol-sha256 $pin
if ($LASTEXITCODE -ne 0) { throw "Report failed" }
Get-FileHash "$study\validation.json" -Algorithm SHA256
```

Each batch claims its three output directories exclusively. Completed batches are
verified on resume. If a process fails, times out or leaves a partial batch, preserve
the directory for investigation. A new attempt requires a fresh study directory.
The reporter checks all run receipts and saved checkpoint digests. It can verify
the same report again without overwriting it. Only the reviewed aggregate from
the original runs belongs in Studio. Fresh timings change the report digest.

Run `uv run --locked pytest -q -k cross` to test the grid with synthetic data.
