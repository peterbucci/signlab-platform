# Evaluate a private checkpoint in Studio

The first end-to-end experiment uses generated XYZ sequences for both development and
independent inference. All five labels are fixtures. The scores test execution,
reproducibility and accounting only. There is no evidence here about recognition of
human signs, a sealed research test or live camera accuracy.

## Start Studio on Windows

In your usual PowerShell terminal, open the repository root on `main` at or after
[the accepted merge](https://github.com/peterbucci/signlab-platform/commit/ffaa24527f6d0ba7096d8406725ff1672c561986).
Start Docker Desktop with Linux containers. Use Python 3.10+ and Compose v2.
The first build downloads images and locked dependencies, including TensorFlow.
The development stack resumes queued work. Use only the development project with
no pending private work. Leave existing credentials and volumes in place.

```powershell
python --version
docker compose version
docker info --format '{{.OSType}} {{.ServerVersion}}'
```

Continue when Docker reports `linux` and a server version. See
[Windows checks](STACK.md#windows-checks) if it fails. Stop any editor-only
Vite server using 5180. There is no separate npm or PostgreSQL step.

```powershell
if ($env:SIGNLAB_INBOX) { throw 'Use a clean terminal without a private inbox.' }
python .\tools\studio.py
```

Wait for the Studio and API addresses. Verify both the database and worker connections.

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/health'
docker ps --filter 'label=com.docker.compose.project=signlab-studio-dev' --format 'table {{.Names}}\t{{.Status}}'
```

Expect `api` and `postgres` to read `ok`. Look for five healthy containers
(`studio`, `api`, `postgres`, `worker` and `trainer`). The migration container
exits after setup. Worker health requires successful polling. Check both workers
by completing the run below.

## Walk through a run

Open [Datasets](http://127.0.0.1:5180/#datasets). In the same interactive
terminal, offer the generated raw landmarks and issue a private five-minute code.

```powershell
python .\tools\studio.py prepare-fixtures
python .\tools\studio.py pair
```

Keep the code out of logs and screenshots. Paste into **Pairing code** and select
**Connect Studio** if prompted. Repeat only `pair` if the code expires.
The similarly named `fixtures` command creates extraction-only examples.

1. **Dataset** — Find **Five signs development** under Dry run. Check for 21
   synthetic examples and choose **Register raw version**. Reuse the registered
   version if present. In **Experiments**, enter a name and choose **Create experiment**.
2. **Extract** — Select that dataset and **Hands**, then **Save revision** and
   **Register landmarks**. Wait for **Hands · 21 streams**. The worker checks
   supplied coordinates. No cameras, videos or MediaPipe downloads are needed.
3. **Prepare** — Choose **Open Prepare**, **A · Corrected desktop v2** and a complete
   preview sample. Select **Save plan and preview**, then **Build features**.
   Expect 15 training clips, five validation clips and one short example excluded.
   A preview alone cannot unlock Model.
4. **Model** — Choose **Open Model**. Verify Dense + Attention 459, 30 × 126,
   epoch limit 12 and a single seed `42`. Choose **Save configuration**.
5. **Train** — Choose **Open Train**, check the saved version and select **Start training**
   once. Refresh or visit **Jobs & lineage**. Reopen the same experiment and check
   its run ID, epoch history, validation curve and **Checkpoint registered**.
   Early stopping can end a successful run before epoch 12.
6. **Evaluate** — Follow **Open Evaluate** from this run. Verify the checkpoint and
   choose **generated-a** with four unseen groups. Check **Approve this generated
   independent protocol** and select **Freeze and evaluate**. Only the generated
   groups are eligible. The worker never refits the graph here.
7. **Register** — The report registers automatically. Its confusion matrix must
   cover 20 examples, four per class. Inspect **Report and checkpoint lineage**.
   Refresh to verify the same report. The top-level **Results** tab contains
   reviewed studies. Your report stays with your experiment. Registration grants
   no weight distribution or camera rights. **Export generated aggregates** is
   optional and excludes private example details.

**Optional reuse check.** Go to **Experiment overview**, enter a different name
and choose **Duplicate**. In Model save only a seed change to `73`. In Train
select the new configuration version and train once. Evaluate on **generated-a**.
Use **Compare saved reports** to select the original. Check that both runs have
distinct checkpoints, the same processed input and no extra extraction or build.
Choosing **generated-b** would change the protocol and prevent this comparison.

After jobs finish, `python .\tools\studio.py down` stops the stack and keeps
both volumes. Restart with `python .\tools\studio.py`. Reconnect if prompted
and reopen the experiment without resubmitting any job.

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

The [post-merge run](https://github.com/peterbucci/signlab-platform/actions/runs/51376468518/job/158734662494)
verified one raw-hand registration, nine Prepare jobs, nine training runs, seven
checkpoints, four evaluation jobs across five attempts and two saved reports.
These totals include fault injection, cache and retry cases. The basic walkthrough
needs one fit and one evaluation. Both saved reports and unchanged training
bundles were verified again after inference.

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

[PR #135](https://github.com/peterbucci/signlab-platform/pull/135) completed #110 and #111 for this generated slice.
[The next development pilot](STUDIO_PILOT.md) stops at training validation. Real research intake for
independent evaluation needs a separate permission and protocol review, parent recording
identities for derived clips, privacy review for aggregate release and an explicit
one-time final-test decision. Never tune on a final test. #133 owns the distinct
landmark-layout training requirement. #87 owns camera integration. #29 and #30 can
consume the frozen reports without rerunning inference. The sealed dataset remains closed.
