# Comparing seven classifiers on the same hand movements

[Results and decision](classifiers-results.md) · [Seven model definitions](../reference/classifiers.md) · [Story #99](https://github.com/peterbucci/signlab-platform/issues/99)

Which classifier should stay fixed when [#76](https://github.com/peterbucci/signlab-platform/issues/76)
adds landmarks? This experiment changes only the architecture. It compares one specified
configuration per family. A different search budget or feature set could change the ranking.

## What every model sees

The [PopSign review](popsign-dataset.md) covers source attribution, extraction versions and exclusions.
Of 4,339 clips, automatic checks set aside 282 for gesture review and 153 for tracking review.
Passing the checks cannot guarantee a canonical sign variant. The reviewed split contains
2,488 training clips from 31 signers and 694 validation clips from eight other signers.
All 3,182 remained eligible. The 722 provider test clips and the #17 qualification data stay sealed.

The provider supplies signer IDs. Parent sessions are unknown for every clip, so we use the
reviewed signer groups and distinct recording and content fingerprints. A clip ID identifies
one recording, never an inferred session. We cannot independently check parent-session reuse.

Each example starts and ends at the original isolated clip boundaries. No live detector
chooses a validation window. Use the longest reliable primary-hand track from #75 with at
least ten complete observations. [Feature plan A](../reference/feature-plans.md) resamples by observed
index to 30 rows, subtracts wrist XYZ from each of 21 landmarks, scales and smooths,
then appends velocity. The result is 30 × 126 float32 values. All normalization uses the
current clip. No population statistics are fitted. Only the training partition updates weights.
The class order is **Hello, No, Please, Thank you, Yes**.

## Frozen comparison

- Use each default [#98 preset](../reference/classifiers.md) once per seed, in registry order.
  Repeat for 42, 43 and 44, with identical training permutations within a seed. No search,
  augmentation, warm start or historical weights. The [#66](centering-results.md) trial
  motivated the Dense + Attention reference. All 21 fits start fresh.
- Limit each graph to 300,000 trainable parameters. The presets span 23,957 to 262,918.
  This gives each family the same number of attempts. Capacity and compute costs vary.
- Use Adam at 0.0003, sparse categorical cross-entropy and batches of 32. Keep the earliest
  maximum validation accuracy. Stop after eight epochs without a strict improvement or
  30 epochs total. Reload that checkpoint and verify its predictions before scoring.
- Run one process at a time on CPU, two intra-op threads, one inter-op thread and a
  900-second wall limit per attempt. A missing, timed-out, failed, unavailable or changed
  cell blocks selection. Each cell retains its own status and the available costs privately.

Rank by mean validation accuracy over the three matched seeds. To replace freshly fitted Dense,
a challenger must gain at least **1 percentage point** on average, win at least **two seeds**
and lose at most **2 points of mean recall** on each sign. These are practical thresholds for
this experiment. Among qualifiers within 0.25 points of the best qualifying mean, prefer
fewer trainable parameters, then lower pooled median inference latency, then preset ID.
If none qualifies, retain Dense.

For [#100](https://github.com/peterbucci/signlab-platform/issues/100), keep the reference and at
most two other models that clear the same recall limit and score at least the reference mean
minus 1 point. Order peers by descending accuracy, then by the same size, latency and ID rules.
These decisions freeze a family and configuration. No individual seed becomes a browser default.

## Reproduce the study

Use PowerShell from `services/worker` in a checkout with the locked Python 3.12 environment.
Use the private approved manifest, independently reviewed #25 receipt and its recorded
SHA-256, the local #24 store and a fresh private directory outside the checkout and inputs.
Only the operator with those inputs can repeat the PopSign study.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$study = Join-Path $env:LOCALAPPDATA ("SignLab\comparison-" + [guid]::NewGuid())
$manifest = $env:SIGNLAB_DEV_MANIFEST
$receipt = $env:SIGNLAB_SPLIT_RECEIPT
$splitPin = $env:SIGNLAB_SPLIT_SHA256
$shared = @("--study", $study, "--store", $env:SIGNLAB_FEATURE_STORE)
$diagnostic = @()
if ($env:SIGNLAB_REVIEW) { $diagnostic = @("--review", $env:SIGNLAB_REVIEW) }
$pin = uv run --locked python -m signlab_worker.comparison freeze @shared --manifest $manifest --split popsign-signer-v1 --receipt $receipt --split-sha256 $splitPin @diagnostic
if ($LASTEXITCODE -ne 0) { throw "Freeze failed" }
$pin
```

Keep that protocol digest separately. Inspect `protocol.json` before fitting. It binds the
ordered split, original source digests through the split receipt, features, selection rules,
presets, environment, training source and optional reviewed session. Reuse the original pin
on resume. A new freeze defines another study.

```powershell
uv run --locked python -m signlab_worker.comparison run @shared --protocol-sha256 $pin
if ($LASTEXITCODE -ne 0) { throw "Incomplete comparison" }
if ($diagnostic.Count) { $diagnostic += @("--manifest", $manifest) }
uv run --locked python -m signlab_worker.comparison report @shared --protocol-sha256 $pin @diagnostic
if ($LASTEXITCODE -ne 0) { throw "Report failed" }
Get-Content "$study\validation.json" -Raw
```

The worker rechecks source permissions and cache bytes at the start of each invocation.
Each child reconstructs the ordered feature digest and checks labels before fitting.
Completed attempts remain in place. To continue after stopping between jobs, run the same
command with the saved pin. Preserve any partial or failed attempt for review. The worker
cannot silently reroll a seed. The report checks all run and checkpoint hashes, settings,
graph identities, training schedules and validation counts.

Optional `SIGNLAB_REVIEW` points to the independent #66 `review.json` next to its
`paired.json`. Only after `validation.json` is fixed can the report run the previously
inspected guided session and write `diagnostic.json`. The sidecar fixes clip boundaries
and controls for every model. The original review format predates explicit reservation
roles. The diagnostic reader checks its frozen bytes, sidecar, purpose and group separation
and refuses this format if reservations exist. It cannot authorize a new confirmation.
A replay failure leaves the validation decision intact.
Keep all inputs, predictions, run records, checkpoints and machine logs private.

For synthetic checks without PopSign, run the following from the worker directory.
The tests cover split overlap, changed membership, v1 substitutions, cache corruption,
failed or incomplete grids, score and checkpoint changes, ties and replay provenance.

```powershell
uv run --locked pytest -q -k comparison
```
