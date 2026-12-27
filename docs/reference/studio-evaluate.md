# Studio evaluation

What Studio's Evaluate and Register stages freeze, check and store. For the steps, see
[your first Studio experiment](../tutorials/first-studio-experiment.md). Only generated groups can be
evaluated. The scores test execution, reproducibility and accounting. They are no evidence about human
signs, a sealed research test or live camera accuracy.

## What is frozen

- The same-origin paired browser reads and posts to
  `/monitor/experiments/{revision}/evaluate`. A UUID idempotency key covers one
  submission. Only a registered successful checkpoint of the chosen revision with
  generated development provenance can be submitted. The API verifies its bundle,
  bytes, graph metadata, winning attempt, input contract and permission. The worker
  independently checks the checkpoint hash, reloads safely and verifies the graph,
  parameter count, corrected single-hand contract, source, eligibility, split,
  processed tensor and vocabulary. No source video or MediaPipe is needed.
- The [versioned contract](../../packages/contracts/src/signlab_contracts/evaluation.py)
  permits two reproducible generated datasets. Each has four new signer/session
  groups and 20 ordered clips. The manifest hashes recording bytes, opaque identities
  and labels. Membership includes neither train nor validation. Group checks include
  excluded development recordings. The worker also rejects duplicate or overlapping
  eligible tensors, verifies the corrected transform against its goldens and checks
  the complete held-out tensor digest. Dataset identity is distinct from protocol
  identity. The protocol binds the cohort, layout, tensor, label order, scoring rules
  and timing method. The checkpoint is pinned alongside it so two runs can use the
  same protocol. No caller-supplied paths, datasets, labels or partition overrides.
- [Migration 011](../../packages/storage/migrations/011_independent_evaluation.sql)
  creates a dedicated dataset version on first submission. Immutable
  `score_selection` references it and the private model and retains the full
  frozen job request. The durable evaluation job has its own attempts and a reference
  to the original training run in its request. Its execution never updates training
  status. The dispatcher can call bounded functions only. The isolated trainer
  handles either one fit or one evaluation at a time under the existing CPU, memory
  and runtime limits. A 15-second lease and two attempts bound crash recovery.
- The worker calls the existing warmed single-clip scorer and shares confusion
  accounting with paired validation. Each timing includes one CPU forward pass
  through output readback. Loading, one warm-up, preprocessing, argmax and transport
  are outside the interval. Median and nearest-rank p95 are milliseconds per clip.
  The first largest score wins. Rows are truth, columns predictions. Accuracy is
  trace divided by support. Macro metrics average the five class metrics equally.
  Use zero precision for a class with no predictions.
- This protocol requires all 20 examples and four per class. Missing, excluded and
  failed counts are zero for any publishable report. A missing input, invalid
  prediction or incomplete run yields **no score**. Progress counts confirmed
  recordings, never estimated outcomes. A fresh attempt starts from the frozen
  checkpoint. An explicit retry after cancellation or a terminal failure creates
  a new job. Existing reports and checkpoints survive.
- The API verifies the content-addressed report, rechecks the input, recomputes
  scores from the matrix and publishes only after complete progress under the
  winning lease. The transaction records `evaluation`, `score_result`, the report
  artifact and terminal status together. The comparison uses the same protocol,
  development split, scorer and tensor digest. Reads, export and comparison start
  no jobs. The paired workspace is local and single-operator. The recent view
  returns up to 128 jobs including compatible peers, with this revision first.
  Durable history survives that view limit.

## Before evaluating real recordings

Real research intake for independent evaluation needs a separate permission and protocol review,
parent recording identities for derived clips, privacy review for aggregate release and an explicit
one-time final-test decision. Never tune on a final test. #133 owns the distinct landmark-layout
training requirement. #87 owns camera integration. #29 and #30 can consume the frozen reports
without rerunning inference. The sealed dataset remains closed.
