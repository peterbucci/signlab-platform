# Does correcting wrist centering improve recognition?

[S41 / #66](https://github.com/peterbucci/signlab-platform/issues/66) compares fresh fits of
Dense + Attention #459, TCN #439 and LSTM #417 on the same five signs. The hypothesis is that
subtracting wrist XYZ from **each** landmark (v2) improves validation accuracy over the legacy
flattened-coordinate calculation (v1-live). Both paths resample by observation index first.
Historical training smoothed before resampling. Treat the untouched original models as a
separate reference. This experiment never replaces them or changes the live app.

See the [PopSign validation results](centering-results.md) and the
[independent guided replay](centering-results.md#independent-guided-replay)
for all nine pairs and the recommendation to test Dense + Attention v2 seed 42 locally.

## Evidence before training

| Review | Consequence for this experiment |
| --- | --- |
| [Clip review #58](https://github.com/peterbucci/signlab-platform/pull/72) | The synthetic workflow exercises blind pairing. Human boundary judgments are still missing. |
| [Detector benchmark #73](https://github.com/peterbucci/signlab-platform/pull/80) | No alternative met all checks across both sessions. A longer pause helped one session and increased waiting time. Freeze `signlab-desktop-detection/1`. Keep fresh #74 trials separate. |
| [Tracker comparison #43](https://github.com/peterbucci/signlab-platform/pull/49) | Synthetic checks leave the effect of tracker differences on real signing unresolved. Replaying saved coordinates holds that input constant. |
| [Historical audit](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/legacy-audit.md) | The 310 sequences lack verified signer, session and parent-recording links. Do not infer groups from filenames or reuse the historical split to select a model. |

The [PopSign selection](popsign-dataset.md) supports a controlled development comparison under
[#25](https://github.com/peterbucci/signlab-platform/issues/25). Independent replay remains
necessary to nominate a browser candidate. Keep the provider test partition and any separate
qualification sets closed.

## Reproduce the PopSign development comparison

The [PopSign ASL v1.0 data card](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/)
describes multiple sign clips cut from one person's recording session. Grouping all of
a signer's work together keeps all of that person's sessions on one side of a split.
The `popsign-signer-v1` rule applies only to this licensed development route. Require
verified, disjoint provider signer IDs and preserve the publisher's train and validation
assignments. Retain null session IDs. The recording key identifies the source clip.
Original session boundaries and full parent recording IDs remain unknown. This study
cannot measure within-signer changes across sessions.

The original extraction receipts remain unchanged. A separate training review covers
the operator-approved #75 selection under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Georgia Institute of Technology and Deaf Professional Arts Network supplied the source
videos. SignLab filtered the clips and selected each longest reliable primary hand.
Pose coverage stays in the review. Only hand XYZ observations enter training.

From the repository root, set `$root` to the reviewed private PopSign root and `$study`
to a fresh private directory outside Git. Confirm the selection version before passing
its digest. Use the worker environment described below.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
$selection = Get-Content -Raw "$root\selected.receipt"
$worker = @("run", "--project", "services/worker", "--locked", "python", "-m")
uv @worker signlab_worker.training.popsign --root $root --approved-training-selection $selection --output "$study\input"
$compare = @("compare", "--manifest", "$study\input\manifest.json", "--split", "popsign-signer-v1")
uv @worker signlab_worker.training @compare --output "$study\audit" --audit-only
```

Check the audit before fitting. The projector verifies the selected index and checks
membership across partitions without opening any test stream. The index references
the [#75 inventory](https://github.com/peterbucci/signlab-platform/issues/75) that
checked provider signers across all three partitions. The projector reads train and
validation only. It binds the selection digest and the ordered, reviewed rows to the
review ID. The audit checks signer and clip overlap, file digests and identical observations
before filtering. The review digest detects changes. It cannot authenticate a data provider.
The paired runner freezes the same inputs, rules, training settings and seeds before any fit.
After reviewing the [split receipt](../how-to/train-with-the-worker.md#freeze-a-development-split),
save its digest separately. Use the saved value for every fit on these examples.

```powershell
$receipt = "$study\audit\inputs\split.json"
$pin = (Get-Content -Raw "$study\audit\protocol.json" | ConvertFrom-Json).audit.receipt_sha256
uv @worker signlab_worker.training @compare --receipt $receipt --split-sha256 $pin --output "$study\paired"
```

For the supplementary comparison, stage all three [original ONNX exports](../how-to/enable-local-recognition.md)
and run the following command in the same environment with ONNX Runtime available.

```powershell
uv run --project services/worker --locked --with onnxruntime==1.29.0 python tools/score_centering_originals.py --study $study
```

The original models use v1-live inputs on the same validation tracks. Their training
data and training order differ from the new fits. Only the fresh v2 versus fresh
v1-live pairs isolate centering. This comparison contains no idle or unrelated
movement prompts and cannot establish live detection performance.

## Reproduce the synthetic checks

From the repository root in PowerShell, use Python 3.12, uv and a new private directory
outside any checkout. The first four commands prepare an exact copy of the #65 example.

```powershell
$root = Join-Path $env:LOCALAPPDATA ("SignLab\paired-" + [guid]::NewGuid())
Set-Location services/worker
uv sync --locked
uv run --locked --directory src python -m signlab_worker.training example --plan v1 --output "$root\input"
uv run --locked --directory src python -m signlab_worker.training compare --manifest "$root\input\manifest.json" --split groups-1 --output "$root\audit" --audit-only
```

For validation alone, skip the next block and omit `--replay` from the fit command.
To include the three originals, install the verified local [desktop exports](../how-to/enable-local-recognition.md)
and use Node 24. The CLI accepts `--comparison-root=<directory>` for an alternate export location.
It loads the models in offline Chromium, checks the stored labels and scores within 0.00001
and writes a new private file. No webcam, server or tracker is involved.

```powershell
Push-Location ../../apps/demo
npm ci
npx playwright install chromium
New-Item -ItemType Directory "$root\replay"
node benchmark/pairedReplay.mjs --synthetic --output="$root\replay\paired.json"
Pop-Location
```

Run the full grid from `services/worker`. Each invocation needs a fresh output directory.
The command freezes the protocol again before it starts the first fit.

```powershell
uv run --locked --directory src python -m signlab_worker.training compare --manifest "$root\input\manifest.json" --split groups-1 --replay "$root\replay\paired.json" --output "$root\paired"
Get-Content -Raw "$root\paired\results.json"
```

The fixture supplies 3 training clips and 1 validation clip per sign. All 20 qualify.
Three simulated training signers and sessions are disjoint from the fourth used for validation.
Each clip has a distinct parent. The seven replay prompts deliberately repeat one artificial
motion under all five sign names, idle and unrelated movement. Each classifier should score
one sign correctly and trigger on both controls. Those outcomes test the counting logic.
**No synthetic result can nominate a model or establish accuracy on real people.**

### Observed synthetic results

The first two local passes completed all 18 jobs each. All nine pairs matched on starting weights and
ordered split hashes. Reloaded validation confusion matrices and per-sign replay counts
repeated exactly across passes. Each cell below is the count correct out of five validation
examples for v1-live / v2. The last column is the mean paired change in percentage points
with the sample standard deviation across seeds.

| Family | Seed 42 | Seed 43 | Seed 44 | Change in percentage points |
| --- | --- | --- | --- | --- |
| Dense + Attention | 1 / 1 | 2 / 1 | 1 / 1 | -6.7 ± 11.5 |
| TCN | 2 / 2 | 1 / 2 | 2 / 2 | +6.7 ± 11.5 |
| LSTM | 2 / 1 | 2 / 1 | 0 / 1 | -6.7 ± 23.1 |

All original and freshly trained models produced the expected 1/5 replay score, zero misses
and extras and one activation per control. In all nine comparisons, gains equaled regressions
against both baselines. One validation example moving in a single seed accounts for the
entire mean TCN difference. Keep the original models. No family qualifies for browser testing.

A third pass rejected the seed 44 LSTM pair. Both jobs completed, but their freshly initialized
weight hashes differed despite matching seeds. That pair was excluded from comparison and the
pass was marked incomplete. The worker now copies the first graph's **untrained** tensors to
the second graph and verifies both starting hashes against the first seeded graph. The copy
exists only for the duration of that pair. Each fit starts with a fresh optimizer and a fresh
random stream seeded identically. No trained weights cross between the jobs.

These were Windows CPU checks using Python 3.12.14, TensorFlow 2.21.0, NumPy 2.5.2,
Keras 3.15.1 and Pydantic 2.13.4. Keras and Pydantic differed from the worker lockfile.
Use the locked commands above for new runs. Timings and scores can vary across environments.

## Prepare a development run with explicit session IDs

Review permissions, provenance, identity, group membership and duplicate sources upstream.
The worker checks the consistency of supplied records and hashes. It cannot verify who signed,
resolve aliases, establish consent or authenticate the upstream review. Never relabel the
synthetic example as participant data.

Use the [worker input contract](../reference/training-inputs.md) for the
`<artifact_id>.npy` files and ordered `samples`. Use one **raw** primary hand in capture
order, float32 with shape N x 21 x 3. Supply the following changes to the manifest.

| Scope | Required fields |
| --- | --- |
| Root | `format` = `signlab-centering-development/1`, `purpose` = `development`, immutable `dataset_id`, `split_id`, `review_id`, `label_order`, `samples`. Omit `plan`. |
| Each clip | `artifact_id`, `sha256`, `label`, `partition` (train or validation), globally scoped `signer_id`, `session_id`, parent `recording_id`. |
| Source review per clip | `source_manifest_sha256`, `origin` (licensed or participant), `permission_id`, `permitted_use` = `training`. Use lowercase SHA-256 hex. |
| Hand source per clip | For #75 use `route` = `primary-hand` with `pose` = `present` or `missing`. For the separate hand import use `route` = `raw-hand` and omit `pose`. |

Reject unknown purposes, duplicate IDs, file hashes or identical observation arrays, and
overlapping signers, sessions or parent recordings before excluding short clips. At least ten
observations are required in both arms. All five signs must remain on both sides of the split.
Missing pose does not disqualify a hand track. Neither pose nor a second hand enters the features.

For independent replay use a single approved development session with all original models,
all five signs and both controls. From `apps/demo`, replace `--synthetic` above with
`--development="$root\replay\diagnostic.json"` for the original guided diagnostic v2 file.
The diagnostic **format** is v2 and the original **feature plan** is v1. The bridge uses
[#64 replay](../how-to/replay-saved-gestures.md#re-evaluate-a-saved-attempt) and keeps the exact frame membership.
Supply a separate reviewed JSON object with the following fields.

- `format` = `signlab-centering-replay-review/2`, `purpose` = `development`, `review_id`.
- `role` = `fresh-confirmation`. Verify the session has never been used for detector tuning
  and is separate from sealed qualification and quarantined feedback before assigning this role.
- `diagnostic_sha256` for the exact input file and `sidecar_sha256` for the paired replay file.
- `signer_id`, `session_id` and `recording_id` disjoint from the entire source inventory.

Pass the real manifest and split ID, `--replay` and `--replay-review "$root\replay\review.json"`
to both audit and fit. Supply the approved `--receipt` and `--split-sha256` at fit time
as in the PopSign example. Review the frozen settings and receipts before interpreting scores.
Use a new directory for any retry. Never publish landmarks, individual predictions, group IDs,
review files, model weights, local paths or raw run records.

## Replay a completed validation study

For the original #66 study and v1 replay review, use the
[pre-receipt checkout](https://github.com/peterbucci/signlab-platform/tree/43bea7941331d0eb5a504e005046e160cb62b162)
and its recorded environment. Keep those frozen files intact. New fits require the current
worker, a split receipt and a v2 review for any fresh replay.

If the guided session arrives after training, keep the original study intact. In the
local demo, open **Evaluation → Guided Recognition Test**. Enable **Review gestures
after the test**, complete all five signs and both controls, then choose **Download
diagnostics**. Use a fresh, independently reviewed session with the original detector
and all three original models. Exclude sessions used to tune the detector.

Start at the repository root with the PopSign setup above. Use the same runtime and
training code that produced the validation study. Set `$fits` to the completed directory
containing `protocol.json`, `results.json` and the 18 job directories. Put the approved
diagnostic in a separate private replay directory. Generate the paired file with
the same Node, Chromium and desktop exports used for the synthetic replay.

```powershell
$fits = Join-Path $study "paired"
$session = Join-Path $study "replay"
Push-Location apps/demo
node benchmark/pairedReplay.mjs --development="$session\diagnostic.json" --output="$session\paired.json"
Pop-Location
```

Check that the camera sampled every prompt, including idle and movement. A frame
with no detected hand counts. An attempt with frames only before or after the prompt
is excluded and blocks nomination. Regenerate older paired files with this check.

Check the source, permissions, disjoint IDs and both file digests. Save the review
described above as `review.json` alongside the paired file. For a locked study run
the following command from the repository root. For an existing study with a
different recorded environment, use its Python interpreter with `-m` in place of
`uv @worker`.

```powershell
uv @worker signlab_worker.centering_replay --study $fits --manifest "$study\input\manifest.json" --split popsign-signer-v1 --replay "$session\paired.json" --replay-review "$session\review.json" --output "$study\rescored"
```

The command repeats the audit with the review and checks the frozen protocol, inputs,
recipe, checkpoints and validation summary before scoring. It never refits a model.
Read the new private `rescored/results.json` for per-seed replay outcomes and decisions.
Use a fresh output directory outside the study, manifest and replay directories.

## Read the private results

- `protocol.json` records the hypothesis, metrics, selection rule, software and input hashes,
  split counts, exclusions by sign, eligible clips without pose, detector and planned jobs.
  `inputs/` contains the two ordered projections. `v2-recipe.json` saves settings for #76.
  Refit on matched coverage if its usable inputs change.
- Each family runs seeds **42, 43 and 44**, alternating which version runs first. Each job starts
  in a fresh CPU process with 30 x 126 position and velocity features, Adam at 0.0003, batches
  of 32 and patience 8. The limit is 2 epochs for synthetic checks and 30 for development.
  The earliest best validation epoch wins. Verify matching initial weights and ordered split
  digests, safe reload, validation accuracy and the digest of each private `best.keras`.
- `results.json` preserves failed pairs, per-seed outcomes, means and sample standard deviations.
  Confusion rows are true labels and columns are predictions in `label_order`. Training time
  includes epoch validation and checkpoint writes. Inference measures single-clip calls.
  Browser WASM and Keras CPU timings cannot establish a relative live speedup.
- Replay compares first visible decisions on identical prompts. Count later sign predictions as
  extras, absent predictions as misses and control activations individually. Separate incomplete
  evidence from misses. With fixed boundaries and a first-maximum classifier, activation counts
  are shared by design. This comparison cannot measure new detection behavior.

For each family require three valid pairs, positive mean validation gain, no seed losing accuracy
and no drop in mean recall for any sign. Each seed also needs complete independent replay with
at least as many gains as regressions against **both** its fresh v1 partner and the original,
and no increases in misses, extras, idle or movement activations. Only then consider the
preselected seed 42 for local browser testing under #67. Otherwise retain the originals.
No outcome here authorizes deployment.
