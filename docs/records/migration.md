# Migration and evidence preservation

Start from a new repository. Keep existing checkouts, private storage, Git history and the original SignLab roadmap intact. Reuse selected components only after verifying their licenses, dependencies and tests. This plan deliberately brings the research workspace forward in a separate project while keeping the public camera demo independent.

## Source inventory

| Source | Pinned identity | How to use it |
| --- | --- | --- |
| Original Python desktop project | `0e630168727e0d526a1f040ce912db26c1cefc72` | Treat the Streamlit and PyQt workflows as reference behavior. Preserve databases, runs and recordings in controlled storage. |
| January React and FastAPI prototype | `601a6aec5a366f481948aa8438c535d4f1fb255b` | Review its React result views, plan editor, model settings, SQLModel migrations, job contracts and worker. Test each port separately. |
| [SignLab](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13) | `c923c4ae82e87f558ca1196b4861b581de29fa13` | Reuse reviewed public history, worker pipeline, timestamp detector, schemas, grouped evaluation, parity fixtures and benchmark harness. |

The January live page encodes camera frames as JPEGs and sends requests to the server on a timer. Remove this path. The earlier API could execute jobs inline and its log broker was process-local. Port only the contracts and tested behavior that fit durable out-of-process execution. Do not copy a complete directory, environment file or historical Git tree into a public repo.

## What is available immediately

The bundled offline catalog is a deterministic projection of the [reviewed public export](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/legacy/export/v1). It contains all 464 registry records, including failures and one historical running state. The latter must never enqueue work. Keep both `record_id` and `source_run_id` because names like `run_003` repeat. Availability is a historical observation. The archive contains no checkpoint bytes.

| Selected record | Family | Correct on the reused 62 clips | Correct on labeled desktop attempts |
| --- | --- | --- | --- |
| `run-000354` | GRU | 53 / 62 | 45 / 100 |
| `run-000417` | LSTM | 51 / 62 | 64 / 100 |
| `run-000439` | TCN | 54 / 62 | 69 / 100 |
| `run-000459` | Dense network with attention, historically called `mamba` | 52 / 62 | 74 / 101 |

The final column summarizes recorded feedback on 401 scored attempts out of 532. Exclude 131 unlabeled entries from that denominator. These sessions were uncontrolled. The four classifiers reused the same 62 clips without signer or session separation. The learned vocabulary omitted the idle label. All of these results are development evidence. For the TCN, the prompt **yes** scored 11/14 on clips but only 2/20 in live feedback. Use that discrepancy to design regression cases. It does not establish lag as its cause.

## Restore private links without moving the evidence

1. Inventory and independently back up the original Git object history, SQLite files, run and sweep directories, plans and permitted artifacts. Stop writers or use consistent database snapshots. Test restoration on a different root. A metadata index cannot recover model weights.
2. Mount sources read-only outside the repository. Resolve stable IDs to a root-relative allowlist. Strip the obsolete prefix only after validating the expected logical suffix. Reject ambiguous short names, escapes, conflicting checksums and missing files.
3. The source audit found **525** stored segment paths with obsolete prefixes. All 525 corresponding basenames were present in the current segment directory. Verify identity before marking a match. Keep the remaining seven attempts with no segment reference. Never synthesize missing data.
4. Check the four selected model hashes and any other available digests without opening serialized models. Keep a separate private mapping table and audit report. Create no writes against the historical databases.
5. Stage PostgreSQL imports in a transaction keyed by source and record ID. Reimport and verify stable counts, four selected IDs, split sizes, configuration digests, null metrics and explicit availability. Validate failure paths with wrong and missing roots. Roll back only the staging import on mismatch.
6. Rehearse the migration on synthetic fixtures, then inspect approved local evidence. Keep participant media, timestamps, notes and individual feedback private. Reuse or training requires a separate authorization decision.

The local development ONNX candidate is distinct from the four historical Keras models. The old input was 30 frames × 126 features across five targets. The [candidate](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/cards/popsign-tcn-portable-export-candidate-v1.md) uses 64 × 126 hand-local features and a sixth constructed class. Its existing zero abstention threshold and unresolved distribution rights preclude treating it as a release model. Keep the candidate local and reuse the pinned temporary staging workflow.

## Workflow acceptance matrix

The [source audit and fixture map](2026-12-22-workflow-inventory.md) traces each action to the [approved Version 2 design](../explanation/product-design.md). Keep all earlier entry points through verified replacement and rollback.

| Original action | Replacement and proof | Stories |
| --- | --- | --- |
| Extract from clips | Select an approved dataset, preview counts, extract and retry failures | S16 |
| Build and run a preprocessing plan | Version transforms, preview shapes and compare feature goldens | S17, S18 |
| Save model and global settings | Validate and clone immutable drafts without retraining | S19 |
| Train and inspect logs | Submit once, cancel, recover and reattach with a cursor | S13, S14, S20 |
| Results Explorer and Compare Runs | Search, inspect all seven sections and compare up to four compatible runs | S15, S22, S23 |
| Sweep Trainer and Explorer | Preview cost, resume variants, show seed dispersion and inspect runs | S21, S23 |
| Import a live model | Verify an approved ONNX manifest, activate a version and rehearse rollback | S05, S26 |
| Desktop capture and replay | Local workers, explicit consent, timestamped replay, interruption and teardown | S05–S10 |
| Live corrections and model comparison | Opt-in local feedback, reviewed private import and separate metrics for misses and wrong labels | S24 |
| Optional spoken output | Test explicit opt-in, once per finalized event, off by default and cancelled on stop | S09 |
| Remove stale runs and feedback | Preview scope, archive reversibly in the new workspace and retain protected originals | S22, S24 |

## Go or roll back

Keep the previous UI and database snapshot available. Run a clean-machine walkthrough and an interrupted-job recovery. Compare source and destination counts and identities, then run the browser contention test. On a failed gate, stop new jobs, preserve the failed attempt, restore the last compatible metadata snapshot and static release independently, and reverify the active bundle. Keep the demo in preview-only mode if no approved model is available. Retire no original storage as part of this transition.
