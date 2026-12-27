# PopSign pilot plan for Studio

**Proposed, awaiting approval** · [#136](https://github.com/peterbucci/signlab-platform/issues/136)
· [Roadmap](../ROADMAP.md)

This plan covers one real training run in Studio, using the reviewed PopSign development clips. It does
not authorize new access, permission changes or training.

**What has to come first.** #136 was updated on 2026-12-25. The desktop start
([#140](https://github.com/peterbucci/signlab-platform/issues/140)), the reusable landmark datasets
and splits ([#141](https://github.com/peterbucci/signlab-platform/issues/141)) and the end-to-end
Studio flow ([#142](https://github.com/peterbucci/signlab-platform/issues/142)) must be verified
with generated data. The clips then enter Studio as one immutable landmark dataset in the #141
registry, not through the current per-experiment Extract stage.

The [#135
rehearsal](https://github.com/peterbucci/signlab-platform/actions/runs/51367469983/job/158703331179)
proved the [generated workflow](../tutorials/first-studio-experiment.md) with a second checkpoint
and a comparable report, and no additional extraction or Prepare jobs. Those scores only verify
execution. The next question is whether Studio can reproduce the reviewed development inputs and
train one private reference model.

## What can be reused

This audit uses existing aggregate evidence. It does not establish current file
availability, permission for a new use or a live Studio registration.
The [#108 inventory](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-stabilization.md) verified 4,339 clip records, 8,678 streams,
both feature batches and 3,182 development input digests. A fresh private check
requires approval.

| Evidence | Decision for the pilot |
| --- | --- |
| [#75 PopSign ASL v1.0](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md) | Preserve Georgia Institute of Technology and Deaf Professional Arts Network attribution under CC BY 4.0 and the automated filtering record. The extraction receipt alone covers extraction. Use only the approved development projection of the existing primary hands. No video, pose extraction or rescanning the full collection. |
| [#66 development review](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-protocol.md) and [#25 split](https://github.com/peterbucci/signlab-platform/issues/25) | Candidate licensed training review and frozen `popsign-signer-v1` receipt. Keep the provider assignments, row order, clip and content identities. Session and full parent recording IDs are unknown. A signer is the grouping unit. |
| [#99 corrected A cache and published digests](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-results.md#reproduction-identifiers) | First choice for direct reuse after identity, permission and tensor checks. Verify the reviewed source manifest, receipt, ordered rows, plan, implementation, cache version and feature bytes. A valid catalog index alone cannot satisfy a managed training binding. |
| [#76](https://github.com/peterbucci/signlab-research/blob/main/studies/landmarks-results.md) and [#100](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md) | Preserve the 2,475 training and 693 matched validation study separately. Substituting that cohort would change both membership and the scientific question. |
| [Historical evidence](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-stabilization.md) | Keep the 464 archive records, legacy sequences and old checkpoints for provenance. The 310 historical sequences lack verified grouping. Exclude prior weights, participant recordings and camera sessions. |

## Exact development population

| Partition | Hello | No | Please | Thank you | Yes | Total | Signers |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Train | 446 | 522 | 533 | 467 | 520 | 2,488 | 31 |
| Validation | 139 | 143 | 146 | 132 | 134 | 694 | 8 |

Require all 3,182 eligible rows in the original order with zero signer, recording
or content overlap. Reject reassignment even if signers remain disjoint. Preserve
unknown sessions as null. Automatic gesture and tracking filters can bias the
population. Validation influenced checkpoint selection and prior research.
Leave all 435 flagged examples, the 722 selected provider test examples and
qualification sources outside the allowlist. Keep all sealed inputs closed.

## Why the current UI cannot start this run

1. [Intake](../../packages/contracts/src/signlab_contracts/intake.py) requires known
   sessions for development and caps the offer at 63 clips. The [review reader](../../services/worker/src/signlab_worker/intake.py)
   limits input to 100,000 bytes and 126 entries. [Prepare](../../packages/contracts/src/signlab_contracts/prepare.py)
   and [job progress](../../packages/storage/migrations/006_job_progress.sql) also
   bound ordinals or totals. Use bounded batches under a single frozen membership.
2. [Prepare](../../services/worker/src/signlab_worker/prepare.py) builds a generic
   training manifest. The [Model API](../../services/api/src/signlab_api/model_stage.py)
   and [trainer](../../services/worker/src/signlab_worker/training/studio.py) require
   explicit grouping and zero unknown sessions. Reuse the [licensed signer policy](../../services/worker/src/signlab_worker/training/inputs.py)
   and [split checks](../../services/worker/src/signlab_worker/training/splits.py)
   only for this verified route. Never fabricate session IDs, loosen the default
   rule, alias a provider identity to a digest or split the cohort into experiments.
3. [Evaluate](../../packages/contracts/src/signlab_contracts/evaluation.py) accepts
   generated independent protocols only. Keep that gate. End the real pilot at
   Train with a verified private checkpoint and development validation.

**Scale check on the accepted revision.** Using invented identifiers and the class
counts above, the offline checker accepted 3,182 metadata rows and verified the
split receipt. It rejected overlap, duplicates, changed order and missing sessions
on the generic route. Studio's development partitions and job progress accepted
63 rows and rejected both 64 and 3,182. The corrected A plan digest matched #99.
Only metadata was exercised. The projected feature tensor alone would occupy
48,111,840 bytes before packaging. Full pipeline capacity still needs verification.

## Approval sequence

1. Prove the integration on generated inputs at the target scale, including
   rejection, cancellation, restart and cache checks. No private mount.
2. Request owner approval for read-only verification of the development-only
   manifest, licensed review, split receipt, primary hands and A cache. Reconcile
   [all #99 pins](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-results.md#reproduction-identifiers) before scheduling.
   Stop on scope, count or hash discrepancies. Preserve all originals. Seek
   separate permission for any new access, permission change or derivative.
3. Reuse the exact verified features when possible. If only the cache format is
   incompatible, seek approval for a deterministic conversion or Prepare from verified
   hand streams. Check ordered float32 feature bytes against #99 before training.
   Use corrected desktop v2 A with at least ten observations, 30 × 126 per clip,
   wrist-relative positions and velocities, original vocabulary order and
   clip-local normalization. No fitted population statistics or historical v1.
4. After explicit training approval, save one fresh Dense + Attention 459
   (`dense-459-v1`) configuration. Use seed 42, Adam 0.0003, batch 32, at most
   30 epochs, patience eight and the earliest highest validation accuracy.
   Keep Studio's single CPU thread, one active fit, 3 GiB and 30-minute deadline.
   Record runtime differences from the [offline comparison](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-protocol.md).
   The new run is a reproducibility check with no target accuracy.
5. Reopen and inspect version IDs, hashes, split, run, attempts, curves, best
   epoch and private checkpoint. Expect zero new extraction jobs, zero feature
   builds on a verified cache hit and one research run. Record any approved
   conversion or rebuild separately. Retain private evidence locally and report
   only approved aggregates. No independent score, export or model distribution.
