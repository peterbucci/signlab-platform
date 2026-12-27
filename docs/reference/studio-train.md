# Studio training

What Studio's Train stage submits, checks and stores. For the steps, see
[your first Studio experiment](../tutorials/first-studio-experiment.md) or
[train several seeds](../how-to/change-an-experiment.md#train-several-seeds). The generated fixture
measures no real sign recognition performance.

## Data and execution boundaries

- The paired, same-origin API exposes GET and POST at
  `/monitor/experiments/{revision}/train`. A submission pins a configuration ID,
  ordinal, digest, verified build ID, optional saved seed and a UUID idempotency key.
  Repeating a matching request returns the same schedule. Refreshes issue reads only.
  History returns the newest 64 runs of this revision. The database keeps older
  evidence. No file locator or download endpoint is exposed.
- [Migration 010](../../packages/storage/migrations/010_managed_training.sql) adds
  `fit_schedule` for a sweep of 1–8 seeds, `fit_epoch` keyed by attempt and epoch,
  and `fit_result` linking the publication receipt and registered model to the job.
  A seed has one research run and one durable job. Up to two lease attempts have
  independent histories. The #21 progress window rolls over at 16 events. Epoch
  evidence remains append-only. The dispatcher invokes named functions only.
- The API rechecks the verified #24 receipt and bytes, vocabulary, identity and
  split at submission. The worker loads the authority and split metadata, ordered
  projection and processed bytes. It verifies membership before exclusions, group
  isolation by signer, session and recording, applicable permission, implementation,
  hashes, finite unmasked features and coverage of all five classes on each side.
  The generated fixture has one clip per recording. Require reviewed parent grouping
  before using multi-clip recordings. No fitted statistics apply to A.
- Only corrected plan A matches the seven current Studio contracts. Changing to
  historical v1 produces a distinct Prepare artifact on the same extraction. It is
  blocked even at 30 × 126. Building A again can
  reuse the exact verified batch. A genuinely different hand/pose input requires
  [#133](https://github.com/peterbucci/signlab-platform/issues/133) before it can
  train. Do not treat shape equality as compatibility.
- The trainer uses the locked [fit loop](../../services/worker/src/signlab_worker/training/fit.py),
  with Adam 0.0003, batch size 32, deterministic single-threaded CPU operations,
  1–30 epochs and patience eight. The earliest highest validation accuracy wins.
  Training runs in a fresh child with a 30-minute deadline. The supervisor renews
  the 15-second lease every two seconds and stops the child on lost ownership.
  A crash can leave unreferenced private bytes. A stale lease cannot publish them.
  The training image excludes MediaPipe and PyAV. It receives no intake mount or
  database credentials. Both trusted consumers share the private results volume.
- The worker reloads the selected model and checks graph identity and prediction
  agreement. It stores immutable bytes by SHA-256. The API verifies the archive,
  weights member, shape, classes, selection and lineage without importing Keras.
  Checkpoint size is capped at 96 MiB and manifest at 32 KiB. A final fenced
  transaction checks the complete epoch series, registers both artifacts, links
  the winning attempt and creates a private model version. The bundle reference
  identifies a provenance manifest. It confers no camera, browser or export approval.
  Keep the PostgreSQL catalog, results volume and credentials together for recovery.

## Reproducibility tolerances

For identical settings and runtime, require equal epoch counts and best epochs,
absolute error ≤ 1e-6 for each train and validation loss and accuracy, identical
initial, graph and weights digests, and maximum prediction error ≤ 1e-6 on reload.
A Keras ZIP carries file metadata. Verify every archive against its own SHA-256.
Do not compare wall time or require identical ZIP hashes across distinct runs.
These tolerances make no cross-platform guarantee.

## Independent evaluation

Training-time validation stays attached to its seed run. [Evaluate and
Register](studio-evaluate.md) use a frozen checkpoint and separate generated groups. A
registered independent report has its own identity and does not authorize camera use or
distribution. The second landmark-layout reuse case belongs to
[#133](https://github.com/peterbucci/signlab-platform/issues/133).
