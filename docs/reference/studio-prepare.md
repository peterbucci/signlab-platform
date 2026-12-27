# Studio preparation

What Studio's Prepare stage checks, builds and stores. For the steps, see
[your first Studio experiment](../tutorials/first-studio-experiment.md) or
[change and compare experiments](../how-to/change-an-experiment.md).
Registration, extraction, preview and build are separate actions. Refreshing a page, pairing again or
duplicating an experiment never starts work.

## Data and scientific boundaries

- The [intake](studio-dataset.md) review remains extraction-only by default. A separately reviewed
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
- [The twelve plans](feature-plans.md) and #102 transformations are shared with the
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

[Migration 008](../../packages/storage/migrations/008_prepare.sql) extends the existing
dispatcher with restricted functions. No direct table grant or ML runtime in FastAPI.
The paired browser uses GET and POST on `/monitor/experiments/{revision}/prepare`.
A POST includes a UUID idempotency key, extraction job, ordered plan and action.
[Migration 013](../../packages/storage/migrations/013_optional_prepare_preview.sql)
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

## What Model receives

The Model stage resolves the selected revision via `prepare_history` → `prepare_result.processed_id`
→ `preprocessing`. Keep the chosen UUID explicit when several outputs exist. Reverify
the private artifact and bind exact plan, ordered channels, dtype, time axis, masks,
vocabulary, grouped split, eligible order and code identity through #102 compatibility
checks. Start with Dense + Attention on A. Version configuration separately from each
seed-specific run and execution attempt. Do not mutate a saved experiment revision.

[Train](studio-train.md) reuses verified A builds. Independent evaluation and release approval
remain separate.
