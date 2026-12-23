# Evaluate a private checkpoint in Studio

The first end-to-end experiment uses generated XYZ sequences for both development and
independent inference. All five labels are fixtures. The scores test execution,
reproducibility and accounting only. There is no evidence here about recognition of
human signs, a sealed research test or live camera accuracy.

## Walk through a run

Use Python 3.10+ and Docker Compose v2 with Linux containers. From the repository root
on the review branch, run the following commands in the Docker user's terminal.

```powershell
docker info
python tools/studio.py
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

If the Windows engine pipe denies access, use a working Docker Desktop user session
or Linux host. Leave the named volumes and existing credentials intact. See the
[stack guide](STACK.md). The static Vite server alone cannot run the private pipeline.

1. Open [Datasets](http://127.0.0.1:5180/#datasets), pair and register **Five signs
   development** once. In **Experiments**, name a new experiment, select that version
   and **Hands**, save and choose **Register landmarks**. This route verifies 21
   generated hand sequences. No footage or manual intermediate transfers are needed.
2. Preview and build **A · Corrected desktop v2** in [Prepare](PREPARE.md). A short
   sequence is excluded, leaving 15 training and five validation clips. In Model save
   Dense + Attention 459 with a 12 epoch limit and seed 42. In [Train](TRAIN.md)
   submit this saved version. Inspect actual validation curves and the registered
   checkpoint. Registration never enables a camera session or weight export.
3. Follow **Open Evaluate** from that run. Inspect the run, plan, vocabulary, split,
   checkpoint and dataset digests. Choose **generated-a**. Approve this protocol
   and select **Freeze and evaluate**. Refresh or open Jobs & lineage. Attempt
   recovery retains the frozen selection. The worker loads the existing graph
   without an optimizer and never fits or changes it.
4. On success the **Register** milestone records the report automatically. Inspect
   support, confusion counts, class metrics, timing and **Report and checkpoint
   lineage**. **Export generated aggregates** downloads an explicit JSON allowlist.
   It excludes file paths, model bytes, experiment names, sample metadata, example
   outcomes, tokens and operator identifiers.
5. Go to **Experiment overview**, enter another name and choose **Duplicate**.
   Keep the input unchanged. Save seed 73 in Model, train that version and evaluate
   the new checkpoint with **generated-a**. Select the first report in **Compare
   saved reports**. The original run remains unchanged. Pick **generated-b** only
   for a separate protocol. Reports across different protocols cannot be paired.

## What is frozen

- The same-origin paired browser reads and posts to
  `/monitor/experiments/{revision}/evaluate`. A UUID idempotency key covers one
  submission. Only a registered successful checkpoint of the chosen revision with
  generated development provenance can be submitted. The API verifies its bundle,
  bytes, graph metadata, winning attempt, input contract and permission. The worker
  independently checks the checkpoint hash, reloads safely and verifies the graph,
  parameter count, corrected single-hand contract, source, eligibility, split,
  processed tensor and vocabulary. No source video or MediaPipe is needed.
- The [versioned contract](../packages/contracts/src/signlab_contracts/evaluation.py)
  permits two reproducible generated datasets. Each has four new signer/session
  groups and 20 ordered clips. The manifest hashes recording bytes, opaque identities
  and labels. Membership includes neither train nor validation. Group checks include
  excluded development recordings. The worker also rejects duplicate or overlapping
  eligible tensors, verifies the corrected transform against its goldens and checks
  the complete held-out tensor digest. Dataset identity is distinct from protocol
  identity. The protocol binds the cohort, layout, tensor, label order, scoring rules
  and timing method. The checkpoint is pinned alongside it so two runs can use the
  same protocol. No caller-supplied paths, datasets, labels or partition overrides.
- [Migration 011](../packages/storage/migrations/011_independent_evaluation.sql)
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

## Acceptance map for #110

Run `python tools/studio.py check` for the isolated PostgreSQL, worker and Chromium
rehearsal. Set `SIGNLAB_SCREENSHOTS` to an empty review directory to retain the
captures. Reviewed generated evidence belongs in the PR. No checkpoint is included.

| Criterion | Test and expected evidence |
| --- | --- |
| 1. Create and resume | [Intake](../apps/studio/browser/intake.mjs) and [Model](../apps/studio/browser/model.mjs) exercise naming, revision controls, drafts, saved versions and reopening. The overview keeps completed milestones separate from the latest attempt. |
| 2. Pin and reuse | [Prepare](../apps/studio/browser/prepare.mjs) and Model check plan compatibility, explicit cache reuse and v1 rejection. [Train](../apps/studio/browser/train.mjs) verifies the same processed ID after returning to v2. |
| 3. Submit and recover | Train and [Evaluate](../apps/studio/browser/evaluate.mjs) cover interrupted workers, bounded retry, explicit cancellation, terminal failure, preserved outputs, duplicate keys, refresh, API restart and denied access. |
| 4. Duplicate and compare | Model and Train change the architecture without recomputing features. Evaluate duplicates the original after successful scoring and changes only the seed. Compare persisted reports on the same unseen groups. |
| 5. Complete and register | [SQL assertions](../tests/catalog_score.sql) check independent job, attempt, version, report and artifact counts. The duplicate adds one fit and one successful evaluation, zero extraction and zero Prepare jobs. No intermediate download or upload. |

Keep #110 open for user acceptance of this generated slice. Real research intake for
independent evaluation needs a separate permission and protocol review, parent recording
identities for derived clips, privacy review for aggregate release and an explicit
one-time final-test decision. Never tune on a final test. #133 owns the distinct
landmark-layout training requirement. #87 owns camera integration. #29 and #30 can
consume the frozen reports without rerunning inference. The sealed dataset remains closed.
