# Prepare an experiment in Studio

Dataset → Extract → **Prepare** produces a verified, development-only input for the [Model
stage](MODEL_STAGE.md). Registration, extraction, preview and materialization are explicit actions. Refreshing
a page, pairing again and duplicating an experiment never start work. The independent test
set stays sealed. No model is trained or evaluated here.

## Reproduce the walkthrough

From the repository root with Python 3.10+ and a working Docker Compose v2 Linux engine,
check the daemon and start the [private stack](STACK.md).

```powershell
docker info
python tools/studio.py
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

1. Open [Datasets](http://127.0.0.1:5180/#datasets), connect with the short-lived code
   and register **Five signs development**. Reuse its registered version on later visits.
   This command creates only deterministic geometric hand sequences. No camera, model
   weights, human media or MediaPipe task download is needed.
2. Under **Experiments**, create a named experiment, select this dataset, choose **Hands**,
   save the revision and click **Register landmarks**. Follow the actual job. Inspect the
   batch of 21 stored hand streams. The fixture starts from raw landmarks, so this step
   verifies and registers them without running a video detector.
3. **Continue to Prepare**. Review the feature plan and any warnings about missing landmarks.
   Dataset shows the original split and Extract shows frame coverage. Keep
   **A · Corrected desktop v2**. You can go straight to **Build features**.
   Both preview and build save the current plan when submitted.
4. Optionally expand **Preview transformations**, choose **Hello · Clip 1 · 20 frames**
   under **Sign example** and click **Run preview**. The progress bar counts all examples
   checked by the worker. Use **View job** for the full activity log. The preview shows
   input frames, output time steps, features per step and the percentage of valid values
   for the selection. Expand **Processing stages** for intermediate shapes. Hover over
   or focus a percentage for exact counts. The dataset estimate beside **Build features**
   shows the split, exclusions and approximate storage for all eligible examples.
   One seven-frame clip is too short. Of 16 training and 5 validation clips,
   15 and 5 respectively qualify. Each eligible input has shape 30 × 126 and the chosen
   sample has 3,780 valid values. The unmasked float32 batch takes 302,400 bytes.
5. Choose **Build features**. Follow progress in Prepare. A direct build checks all
   eligible clips without queuing a separate preview. A short preview clip cannot
   block the build. **Dataset prepared** shows the training, validation and exclusion
   counts. Open **Experiment actions → Data lineage** for selected extraction IDs and current build details.
   **Preparation history** lists previews and builds. Expand a row to inspect the job,
   feature plan fingerprint and any recorded output. A newer preview requires another
   build before opening Model, even when the plan is unchanged.
6. **Repeat build** checks the cache and the bytes again. The job gets a new receipt and
   the same processed UUID. Switch to **v1 · Historical live v1** and build directly.
   The shape and split stay the same. Both plan and output identities change.
   The earlier version remains available through its recorded job and dataset.
7. Return to Dataset and extraction, then **Duplicate**. With unchanged source and streams
   the copy inherits verified preparation history at the time of copying. Later jobs stay
   with the original. A change of source or selected streams needs a new build.

Use `python tools/studio.py down` to stop the local project while retaining its volumes.
A Docker named-pipe denial on Windows can prevent all local Compose commands. Check
`docker context show` and `docker info` in the Docker Desktop user's normal terminal.
Keep the same project and credentials. Never reset the database or results volume to
work around access errors. The Vite-only editor has no authenticated queue backend.

## Data and scientific boundaries

- The [intake](INTAKE.md) review remains extraction-only by default. A separately reviewed
  development version additionally needs a non-placeholder opaque `training_permission`,
  `coordinates` equal to `unmirrored-image-xyz`, and per-clip `partition` of `train` or
  `validation` plus known signer and session tokens. Only approved development material
  belongs in this inbox. An operator must establish consent and exclude independent
  recordings before intake. The application cannot infer rights from file contents.
- The bounded review accepts up to 63 eligible clips per job. Reject unresolved membership,
  duplicate examples, group overlap, absent classes in either partition before or after
  exclusions, changed bytes, nonfinite or degenerate inputs and required streams without
  usable observations. Keep every reviewed member and exclusion in the frozen split.
  This consumes an explicit assignment. Split design controls remain in #25.
- Raw single-hand observations have no trustworthy source timestamps or handedness.
  Only the two exact desktop presets apply. Video requires synchronized #75 streams.
  The worker uses the existing primary-hand projection, time alignment and validity
  masks. Missing coordinates cannot become observed values. Rich plans require their
  exact streams and mask contract. A fully unusable required input blocks publication.
- [The twelve plans](reference/feature-plans.md) and #102 transformations are shared with the
  existing editor and worker. A uses XYZ wrist centering, 63 positions followed by
  63 velocities. V1 reproduces blockwise centering in historical live recognition.
  Historical training centered, scaled and smoothed before nearest-index sampling.
  The desktop plans interpolate first. Shape alone never establishes compatibility.
- Normalization is per clip. No cross-sample parameters are fitted. Both the private
  manifest and catalog keep the statistics digest null. Any future fitted step must
  fit on eligible training members only, pin the resulting digest and apply those
  frozen parameters to validation. Changing that digest must invalidate reuse.
- A geometric video test verifies decoding, detector invocation, synchronization,
  zero-detection accounting and cache publication. It supplies no evidence of positive
  human landmark detection. The generated hand sequences exercise numerical transforms
  independently. Neither fixture measures model quality.

## Publication and recovery

[Migration 008](../packages/storage/migrations/008_prepare.sql) extends the existing
dispatcher with restricted functions. No direct table grant or ML runtime in FastAPI.
The paired browser uses GET and POST on `/monitor/experiments/{revision}/prepare`.
A POST includes a UUID idempotency key, extraction job, ordered plan and action.
[Migration 013](../packages/storage/migrations/013_optional_prepare_preview.sql)
allows a direct build with null sample and preview. A preview specifies a clip ordinal.
A linked build supplies that ordinal and the latest successful preview job ID. Its
signature must still match at build and publication time. Ordinary POSTs stay
bounded to 4 KiB. This route allows 64 KiB. Private receipts are limited to 1 MiB.
The browser receives aggregate counts, identifiers and channel descriptions. For
registered batches the dataset response includes sign names in clip order. Raw
arrays, paths, participant identities and worker tickets stay private.

| Record | Meaning |
| --- | --- |
| `feature_plan` and `prepare_task` | Canonical plan SHA-256, immutable recipe and exact ordered references to registered stream IDs and versions. |
| `execution_job` and attempts | Leased preprocessing job with preview or build handler. The worker obtains the recipe with the current ticket. Existing heartbeats, cancellation and bounded retries apply. |
| `prepare_result` | Receipt digest and signature over the frozen split, eligibility, projection, code and adapter. Only a successful verified build has a processed UUID. |
| `grouped_split`, `preprocessing` and `preprocessing_input` | Membership proof, immutable output and exact included extraction links. Content-addressed #63 storage holds the arrays and manifests. |
| `prepare_history` | Revision-to-job references including compatible copies. Recent history is bounded to 24 jobs plus the latest preview and successful output. Older records remain in PostgreSQL. |

The browser follows #21 events and re-reads the history after a terminal transition.
A cancellation invalidates the ticket. If the API is unavailable, reconnect to the
same revision before taking another action. After failure, check the source, permission,
grouping and mounted storage, then explicitly retry. Temporary bytes and unreferenced
cache entries confer no successful outcome. The API verifies the receipt, private
manifest and output bytes. Final publication and completion share a transaction with
a fresh lease check. Cache hits add a receipt without duplicating the processed row.

## Verification and Model handoff

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

This uses a fresh isolated PostgreSQL project and the production images. The browser
rehearsal also downloads the pinned MediaPipe tasks for the separate #23 geometric clips.
The [Prepare test](../apps/studio/browser/prepare.mjs) runs real queue consumers. A test
wrapper pauses after the second progress event for reload, API restart and cancellation,
or raises a write interruption. [SQL assertions](../tests/catalog_prepare.sql) check
publication, exclusion, lineage, cache identity and absence of downstream jobs.

The Model stage resolves the selected revision via `prepare_history` → `prepare_result.processed_id`
→ `preprocessing`. Keep the chosen UUID explicit when several outputs exist. Reverify
the private artifact and bind exact plan, ordered channels, dtype, time axis, masks,
vocabulary, grouped split, eligible order and code identity through #102 compatibility
checks. Start with Dense + Attention on A. Version configuration separately from each
seed-specific run and execution attempt. Do not mutate a saved experiment revision.
[Train](TRAIN.md) reuses verified A builds. Independent evaluation and release approval remain separate. Keep #110 open until a full
run, registered evaluation and compatible fork are independently verified.
