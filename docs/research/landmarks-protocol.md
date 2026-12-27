# Which landmarks help on the five PopSign gestures?

[Study #76](https://github.com/peterbucci/signlab-platform/issues/76) holds Dense + Attention
fixed, following the [architecture decision](classifiers-results.md). The comparison changes
what the model sees. It uses the [reviewed PopSign sources and credit](popsign-dataset.md) and
[versioned feature plans](../reference/feature-plans.md). The camera and browser models stay unchanged.

See the [validation results and coverage](landmarks-results.md) for the completed study.

## Before fitting

Keep the original isolated clip boundaries. No live detector, face task, guided replay or
additional extraction enters the study. Use the #25 signer split and #99 membership in order.
All 2,488 training and 694 validation examples must reproduce the original plan A features
byte for byte. Never open the 722 provider test clips or use #17 qualification data.

The five hypotheses are that location near the head helps **Hello**, limited wrist travel
leaves finger shape especially important for **No**, circular motion near the chest helps
**Please**, motion from the mouth helps **Thank you**, and orientation relative to the
forearm helps **Yes**. A change in overall accuracy cannot establish any of those mechanisms.
Image XY alone cannot distinguish forward motion from a change in apparent scale.

| Order | Plan | Additional information | Paired references |
| --- | --- | --- | --- |
| 1 | A | Corrected v2 primary hand positions and velocities | Fresh reference |
| 2 | A-image | Wrist position and velocity in the image | A |
| 3 | A-body | Wrist relative to shoulder midpoint, scaled by shoulder width | A and A-image |
| 4 | A-arms | A-body with shoulder and elbow positions and velocities | A-body |
| 5 | B | Two independent local hand shapes and velocities | A |
| 6 | C | A-arms with the second hand and its body-relative path | A-arms and B |
| 7 | D | C with both wrists relative to nose and mouth corners from Pose | C |
| 8 | A-forearm | A-arms with hand-axis orientation relative to the forearm and its rate | A-arms |
| 9 | C-distance | C with inter-wrist distance and its rate | C |
| 10 | C-torso | C with shoulder and hip motion relative to torso center | C |

Also compare every fitted challenger with A. The orientation proxy measures wrist-to-middle
knuckle alignment in XY. It cannot establish the 3D palm normal or wrist rotation in depth.

## Coverage and missing observations

PopSign supplies no recorded dominant side in the review. Use the longest unambiguous
primary track, breaking ties by lower ID. Choose one other track by maximum overlap.
Neither labels nor frame-by-frame handedness change the chosen slots.

The [worker](../../services/worker/src/signlab_worker/landmark_study/features.py) uses the
[existing recipes](../../packages/contracts/src/signlab_contracts/presets.py), with the primary
fixed to longest for both forearm variants. For that control only, choose one anatomical
arm by comparing the primary wrist to visible Pose wrists. Require a nearest wrist within
0.10 normalized image units and a margin of 0.02 if both are visible. Require at least ten
votes and 80% agreement. Otherwise the forearm control is unavailable for that clip.
This vote assigns an arm to a track. It does not establish signing dominance.

1. Use the same 30-point clock and #24 channel order, visibility, interpolation and derivative
   rules. A, A-image and B are independent of Pose. D uses Pose with Face Landmarker off.
2. A clip needs at least **10 of 30** aligned rows with every requested channel valid,
   including derivatives. The second local hand must also pass the #24 minimum of ten
   consecutive source observations. Keep missing values as NaN in the private cache.
3. A plan needs **80% coverage for each sign in each partition** to enter training. Use one
   intersection of the passing plans and require the same floor again. These are operational
   minimums for this comparison, chosen before fitting. They limit the impact of sparse
   streams and prevent a high pooled count from hiding a missing sign.
4. Keep the primary 126 channels unchanged. Fit each supplemental channel's mean and population
   standard deviation on complete rows of the shared training clips only. Use unit scale for
   constant channels. Mask out the entire supplemental block on incomplete rows by setting its
   standardized contribution to zero and appending a validity bit to every row. No absent
   hand is copied or treated as a measured zero. A-image and A-body each have 130 raw channels
   and 131 model inputs. A has 126.
5. Fit every passing plan on exactly the same training rows. Select the earliest peak on
   matched validation only. After checkpoint reload, score all validation clips supported by
   the plan. Preserve the original order. A missing input counts as a miss in the full cohort,
   separately from wrong classes in the confusion matrix. A plan below the floor has coverage
   counts only.

## Decision for the next comparison

Each plan starts fresh with seeds 42, 43 and 44, the same shuffled example order per seed,
Adam at 0.0003, batches of 32, sparse categorical cross-entropy and up to 30 epochs with
eight epochs of patience. Only the input width changes in Dense + Attention. Run one CPU
process at a time, with two compute threads, one inter-op thread and 900 seconds per fit.
A failed, missing or changed run blocks selection. Keep the originals on disk.

Always retain A. A richer plan must beat A by **at least one percentage point** on matched
validation, win at least two seeds, and lose at most two recall points per sign in both
cohorts. Full-cohort accuracy must at least match A. Among qualifying plans within 0.25
points of the best matched mean, prefer smaller input width, then faster pooled median
inference, then plan name. Carry at most that one challenger with A to
[#100](https://github.com/peterbucci/signlab-platform/issues/100). These are development
criteria. The same validation clips guide stopping and comparison.

## Repeat locally

Use the locked Python 3.12 environment in `services/worker`. The operator needs the original
approved #75 root, #66 development manifest, #25 split receipt and the independently published
[#99 split digest](classifiers-results.md#reproduction-identifiers). Keep all paths private.
The study directory must be new and outside Git, source data and earlier studies.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$study = Join-Path $env:LOCALAPPDATA ("SignLab\landmarks-" + [guid]::NewGuid())
$job = @("--study", $study, "--manifest", $env:SIGNLAB_DEV_MANIFEST)
$split = "12f1fbd5240680990977a5216d813dc14d8d09c8f748a287878f17802d357eb5"
uv run --locked python -m signlab_worker.landmark_study build @job --root $env:SIGNLAB_POPSIGN_ROOT --receipt $env:SIGNLAB_SPLIT_RECEIPT --split-sha256 $split
```

Save the last printed line separately as `$cachePin`. Inspect the coverage and protocol
before training. Keep the printed protocol pin separately and reuse it when resuming.

```powershell
$pin = uv run --locked python -m signlab_worker.landmark_study freeze @job --cache-sha256 $cachePin
if ($LASTEXITCODE -ne 0) { throw "Freeze failed" }
Get-Content "$study\protocol.json" -Raw
uv run --locked python -m signlab_worker.landmark_study run @job --protocol-sha256 $pin
if ($LASTEXITCODE -ne 0) { throw "Incomplete grid" }
uv run --locked python -m signlab_worker.landmark_study report @job --protocol-sha256 $pin
Get-Content "$study\validation.json" -Raw
```

The private output retains the expanded recipes, split and feature digests, fitted statistics,
environment, checkpoints, individual predictions and measurements. Repeating `run` verifies
completed jobs and starts only unclaimed ones. Repeating `report` verifies the grid and refuses
a different report at the same destination. Synthetic tests run without any participant data.

```sh
uv run --locked pytest -q -k landmark
```
