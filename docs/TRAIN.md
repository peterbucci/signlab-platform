# Train a saved Studio configuration

This is development training for #27. The numerical fixture exercises the stack and
reproducibility. It measures no real sign recognition performance. Training-time
validation selects a checkpoint. It is distinct from independent evaluation and camera
testing. The sealed set is outside this workflow.

## Start from the repository root

Use Python 3.10+ and Docker Compose v2 with Linux containers. Run these commands in
the Docker Desktop user's terminal. On Windows an engine pipe permission failure
blocks Compose. Check `docker context show` and `docker info` in that terminal.
Keep existing credentials and named volumes. No reset or re-import of private files
is needed. See [the stack guide](STACK.md).

```powershell
docker info
python tools/studio.py
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

1. Open [Datasets](http://127.0.0.1:5180/#datasets), pair locally and register **Five
   signs development** once. Create a named experiment, select this version and
   **Hands**, save the revision and **Register landmarks**. The generated route
   registers 21 raw streams without video.
2. In [Prepare](PREPARE.md), choose **A · Corrected desktop v2** and click **Build features**.
   Confirm 15 train, 5 validation and 1 excluded. The split, eligibility and ordering
   are frozen. The processed tensor is 20 × 30 × 126 float32 values.
3. [Open Model](MODEL_STAGE.md), choose Dense + Attention 459, set the limit to 12
   epochs, enter `42, 43, 44` and save. This is the original attention architecture.
   Genuine Mamba remains a different family. Existing presets and parameter counts
   are unchanged. A saved version contains a configuration and no learned weights.
4. **Continue to Train**. In **Training setup**, check the saved configuration,
   epoch limit, seeds and run count. Expand **Training settings** for optimizer
   and early stopping details. Check **Training data** for the dataset, example
   counts and signs. **Experiment actions → Data lineage → Input lineage** shows
   the processed dataset and grouped split identifiers. Choose **Start training**
   in the header once. Inspecting a past run leaves the next training setup unchanged.
   Pick a run to
   inspect completed epochs, loss and accuracy curves, the numerical history,
   attempts and Jobs & lineage. Refresh or reconnect to recover persisted evidence.
   On a terminal run expand **Checkpoint and run lineage** for IDs and hashes.
   Training may stop before the epoch cap. A short final progress bar can be a
   successful early stop.
5. Use **Repeat seed 42** for an intentional new run. Duplicate the experiment with
   the same inputs and save GRU with seed 7 for a second graph. Verify processed ID,
   tensor digest, order and split are unchanged. No earlier stages must run.
6. To exercise recovery, cancel an active job in its details. Sibling seeds stay
   queued. Temporary failures retry from initialization under the same seed and run
   ID. A deliberate repeat after cancellation or terminal failure gets a new run ID.
   For a failed input check inspect the Prepare job and private storage before retrying.
   Never replace a missing source with a regenerated sample.

## Data and execution boundaries

- The paired, same-origin API exposes GET and POST at
  `/monitor/experiments/{revision}/train`. A submission pins a configuration ID,
  ordinal, digest, verified build ID, optional saved seed and a UUID idempotency key.
  Repeating a matching request returns the same schedule. Refreshes issue reads only.
  History returns the newest 64 runs of this revision. The database keeps older
  evidence. No file locator or download endpoint is exposed.
- [Migration 010](../packages/storage/migrations/010_managed_training.sql) adds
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
- The trainer uses the locked [fit loop](../services/worker/src/signlab_worker/training/fit.py),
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

## Repeatable verification

With Docker and Node 24 available, enable the browser checks explicitly outside CI.

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

This uses a separate temporary Compose project. Set `SIGNLAB_SCREENSHOTS` to an
empty output directory to keep the generated Chromium captures. The browser rehearsal exercises
actual fits, disconnection, a crash after epoch four, lease expiry, cancellation,
a missing mount, an API restart, and a fresh-process reload of registered checkpoints.
[Test driver](../apps/studio/browser/train.mjs) · [Database assertions](../tests/catalog_train.sql).

For identical settings and runtime, require equal epoch counts and best epochs,
absolute error ≤ 1e-6 for each train and validation loss and accuracy, identical
initial, graph and weights digests, and maximum prediction error ≤ 1e-6 on reload.
A Keras ZIP carries file metadata. Verify every archive against its own SHA-256.
Do not compare wall time or require identical ZIP hashes across distinct runs.
These tolerances make no cross-platform guarantee.

## Independent evaluation

After training, [Evaluate and Register](STUDIO_EVALUATION.md) use a frozen checkpoint
and separate generated groups. Training-time validation remains attached to its seed
run. A registered independent report has its own identity and does not authorize
camera use or distribution. The second landmark-layout reuse case belongs to #133.
