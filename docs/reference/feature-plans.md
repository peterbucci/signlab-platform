# Feature plans

A feature plan is a versioned recipe that turns raw landmarks into the array a classifier reads. To run
one, see [Build a feature batch](../how-to/build-feature-batches.md).

## Presets

All presets give 30 rows. The [generated definitions](../../packages/contracts/features/presets.json) list
the exact steps, and Studio shows the channels in order.

| Preset | Width | Information included |
| --- | ---: | --- |
| v1 | 126 | Original live centering, one hand |
| A | 126 | Corrected v2, 63 XYZ positions followed by 63 velocities |
| A-image | 130 | A plus image wrist position and velocity |
| A-body | 130 | A plus shoulder-relative wrist position and velocity |
| A-arms | 146 | A-body plus shoulders and elbows with velocity |
| A-forearm-left or A-forearm-right | 150 | A-arms plus signed hand-to-forearm angle components and their rates |
| B | 252 | Two separate v2 hand tracks |
| C | 276 | A-arms plus the other hand and its shoulder-relative wrist motion |
| C-distance | 278 | C plus inter-wrist distance and its rate of change |
| C-torso | 292 | C plus shoulders and hips relative to torso center and their motion |
| D | 288 | C plus both wrists relative to the nose and mouth corners |

Start from at least ten raw 21 × 3 float32 observations. Saved features cannot be used as raw landmarks.
V1 and A have the same shape but [different meanings](../../packages/contracts/desktop/README.md), so match
the whole plan and not just the width.

## Synchronized streams

A file with one hand supports only v1 and A. Other presets need registered
[extraction streams](landmark-streams.md) with training permission. Permission to extract is not enough.

- **Hands.** Choose the longest reliable track, or the longest that is mostly left or right. Ties use the
  smaller ID. The other hand is the track that overlaps it most.
- **Units.** Positions use the unmirrored image. Offsets between streams use X and Y only, because hand and
  pose depth differ. Hand scale is the 3D length from the wrist to point 9. Torso center averages the
  shoulder and hip midpoints.
- **Missing points.** Pose points outside the image or below 0.5 visibility or presence are dropped. Missing
  values are masked NaN, never zero.
- **Timing.** The main hand block uses frame order. Added channels use timestamps, with gaps of up to 100 ms
  and at most 50 ms to the nearest observation. Missing rows are never bridged. A second hand needs ten
  consecutive observations.
- **Storage.** Each record has row-major little-endian float32 values. A masked layout adds one boolean per
  value and 30 little-endian int64 timestamps in microseconds.

## Trainer interface

1. Build a `Projection` with `register_projection` and the verified receipt.
2. Save the plan, its `for_plan(plan)` input contract, the split pin and the dataset version with the run.
3. For v1 or A, get the tensors and labels from
   [`prepare_desktop`](../../services/worker/src/signlab_worker/features/batch.py). For other plans, call
   `read_batch` with the saved contract and use the mask.

The cache key covers the inputs, permissions, recipe, split, code, NumPy version and source format. The
model, seed and plan name are not part of it. A plan with fitted statistics must add the training split and
statistics digest to `FeatureSpec`.
