# Reuse landmark features across classifiers

Start with **A** to compare classifiers on the corrected single-hand desktop v2 input. Keep
the reviewed split, processing code and recipe fixed. A different classifier can then consume
the same private dataset version. To study a change in features, make a new version of the
recipe and keep the classifier fixed.

[Studio](../apps/studio/README.md) runs locally at `http://127.0.0.1:5180`. It saves versions
in this browser and exports a recipe as JSON. The Python worker handles authorized samples
and durable dataset publication. For now, exchange recipes and preview summaries by file.
[Job submission](https://github.com/peterbucci/signlab-platform/issues/20) and
[Studio source selection](https://github.com/peterbucci/signlab-platform/issues/23) are
separate integration work. The browser demo and live camera stay independent.

## Try the full path with synthetic data

Use PowerShell from `services/worker` with Python 3.12 and uv 0.12.6. Choose a fresh private
directory outside Git. Keep the store separate from the source. These commands create
twenty synthetic clips, audit the split without fitting, and preview the first eligible clip.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$root = Join-Path $env:LOCALAPPDATA ("SignLab\features-" + [guid]::NewGuid())
uv run --locked python -m signlab_worker.training example --plan v2 --output "$root\source"
$source = "$root\source\manifest.json"
uv run --locked python -m signlab_worker.training compare --manifest $source --split groups-1 --output "$root\audit" --audit-only
$pin = (Get-Content "$root\audit\protocol.json" -Raw | ConvertFrom-Json).audit.receipt_sha256
$job = @("--manifest", $source, "--split", "groups-1", "--receipt", "$root\audit\inputs\split.json",
         "--split-sha256", $pin, "--store", "$root\store", "--preset", "A")
uv run --locked python -m signlab_worker.features preview @job --index 0 | Set-Content -Encoding utf8 "$root\preview.json"
```

Select **A** and open `preview.json` in Studio. Expect seven stages including observations,
3,780 valid scalar values in the final 30 × 126 tensor and 302,400 payload bytes for 20 clips.
Use `--plan` with the exported filename in place of `--preset A` to use a custom recipe.
A preview reports one clip's exclusion status. The audit records all split exclusions.

```powershell
uv run --locked python -m signlab_worker.features build @job
uv run --locked python -m signlab_worker.features build @job
```

The second result should have the same version and `cache_hit` set to true. This rechecks
the registered sources and published bytes. The first run registers reviewed references
without copying or modifying the landmark files. Keep the source available for later checks.

For development, supply the original reviewed projection and an independently reviewed
[split receipt](https://github.com/peterbucci/signlab-platform/issues/25) and pin. Never
derive the trusted pin from an unverified receipt. Only eligible rows enter the cache.
A changed split, permission, source, stream association or plan fails verification or creates
a separate version. A failed job cannot silently drop examples. Work on private local storage
and keep source IDs, receipts, recipes linked to private studies, tensors and weights out of Git.

## Choose a recipe

The [generated definitions](../packages/contracts/features/presets.json) list the exact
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
smoothed before nearest-index sampling. Both [desktop plans](../packages/contracts/desktop/README.md)
interpolate first. Start from at least ten raw 21 × 3 float32 observations. Saved desktop
features cannot serve as raw landmarks. V1 and v2 have the same shape but different meanings.
Two raw hands also have 126 coordinates, and the 64-frame candidate uses a different clock.
Check the whole model contract before consuming a batch.

## Use synchronized streams

A single-hand NPY projection supports only v1 and A. For other recipes, use registered
[extraction streams](EXTRACTION.md) with explicit training authorization. An extraction-only
receipt cannot supply that permission. For an individual preview run the following command
with private registry IDs. Omit `--pose-id` for a hands-only plan.

```powershell
uv run --locked python -m signlab_worker.features preview-streams --store $store --preset C --hands-id $hands --pose-id $pose --count 20
```

For a split, add `--streams <private-json-file>` to both preview and build and select the
matching preset. Supply an array in eligible order with one array of registry IDs per clip,
hands first and pose only when required. Register both streams with the shared clip manifest
ID in `extraction_version`, matching the projection's `artifact_id`. The worker verifies origin,
timeline and the original longest hand against the audited NPY before producing a batch.
Reusing these registrations requires no video decoding or landmark extraction.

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

## Use the worker from a trainer

Build a `Projection` from `register_projection` and the verified receipt. Save the plan,
`for_plan(plan)` input contract, split pin and dataset version with the run. Use
[`prepare_desktop`](../services/worker/src/signlab_worker/features/batch.py) with the expected
desktop version to obtain the existing train and validation tensors and labels. Rich trainers
must call `read_batch` with their independently saved input contract and consume the mask.
Neither operation selects a checkpoint or changes the live model.

The cache key covers the ordered registered inputs and permissions, recipe digest, split,
implementation, NumPy version and source representation. The current desktop normalization
is per clip. Future fitted statistics require their training split and statistics digest in
`FeatureSpec`. Model choice, seed and plan display name do not enter the feature digest.

From the worker directory with the Python path above, regenerate contracts with
`uv run --locked python -m signlab_contracts.generate` and run
`uv run --locked pytest -q -k feature`. Run the [Studio tests](../apps/studio/README.md)
for cross-language layouts and the [demo checks](../apps/demo/README.md) for the frozen
desktop tensors. The Python worker verifies those same frozen tensors before cache use.
