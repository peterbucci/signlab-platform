# Feature plans

A feature plan is a versioned recipe that turns raw landmarks into the array a classifier reads.
To run one, see [Build a feature batch](../how-to/build-feature-batches.md).

## Presets

The [generated definitions](../../packages/contracts/features/presets.json) list the exact
transforms. All presets emit 30 rows. Studio shows their channels in trainer order.

| Preset | Width | Information included |
| --- | ---: | --- |
| v1 | 126 | Original live blockwise centering, one hand |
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

V1 recreates **live** processing. The historical training pipeline centered, scaled and
smoothed before nearest-index sampling. Both [desktop plans](../../packages/contracts/desktop/README.md)
interpolate first. Start from at least ten raw 21 × 3 float32 observations. Saved desktop
features cannot serve as raw landmarks. V1 and v2 have the same shape but different meanings.
Two raw hands also have 126 coordinates, and the 64-frame candidate uses a different clock.
Check the whole model contract before consuming a batch.

## Synchronized streams

A single-hand NPY projection supports only v1 and A. Other recipes need registered
[extraction streams](landmark-streams.md) with explicit training authorization.
An extraction-only receipt cannot supply that permission.

- Choose the longest reliable track or the longest with a majority of reported left or
  right observations. Ties use the smaller track ID. The other hand is the track with the
  greatest overlap. Ambiguous detections cannot silently replace a missing hand.
- Position uses original unmirrored image coordinates. For cross-stream offsets use XY.
  Hand depth is relative to its own wrist and pose depth to the hips. Preserve wrist motion
  as its own group alongside wrist-centered shape. Hand scale is 3D wrist-to-point-9 length.
  Shoulder width uses XY. Torso center averages the shoulder and hip midpoints.
- Drop offscreen pose points and explicit visibility or presence below 0.5. A missing anchor,
  zero-length scale or unsupported time sample gives a false mask and NaN. No zero filling.
- The primary desktop block retains the frozen observed-index calculation. Supplemental
  channels use timestamps interpolated on that same 30-point index grid. Compute backward
  differences per second on source observations and use interval midpoints for acceleration.
  Defaults allow a 100 ms gap and 50 ms to the nearest observation. Never interpolate across
  missing source rows. Secondary desktop blocks need ten consecutive observations per run.
- Each record starts with row-major little-endian float32 values. A masked layout adds one
  boolean per value and 30 little-endian int64 timestamps in microseconds. The estimate
  excludes registry and manifest overhead.

## Trainer interface

Build a `Projection` from `register_projection` and the verified receipt. Save the plan,
`for_plan(plan)` input contract, split pin and dataset version with the run. Use
[`prepare_desktop`](../../services/worker/src/signlab_worker/features/batch.py) with the expected
desktop version to obtain the existing train and validation tensors and labels. Rich trainers
must call `read_batch` with their independently saved input contract and consume the mask.
Neither operation selects a checkpoint or changes the live model.

The cache key covers the ordered registered inputs and permissions, recipe digest, split,
implementation, NumPy version and source representation. The current desktop normalization
is per clip. Future fitted statistics require their training split and statistics digest in
`FeatureSpec`. Model choice, seed and plan display name do not enter the feature digest.
