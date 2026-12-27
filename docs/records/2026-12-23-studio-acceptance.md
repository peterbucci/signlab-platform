# Studio workflow acceptance · 2026-12-23

[PR #135](https://github.com/peterbucci/signlab-platform/pull/135) merged as
[ffaa245](https://github.com/peterbucci/signlab-platform/commit/ffaa24527f6d0ba7096d8406725ff1672c561986)
and closed [#110](https://github.com/peterbucci/signlab-platform/issues/110) and
[#111](https://github.com/peterbucci/signlab-platform/issues/111) for generated single-hand data.
The desktop work in [#140](https://github.com/peterbucci/signlab-platform/issues/140) has its own
[owner review](../how-to/review-the-desktop-app.md).

## What was checked

- **Linux, after the merge.** The [stack run](https://github.com/peterbucci/signlab-platform/actions/runs/51376468518/job/158734662494)
  verified the launcher, five healthy services and the isolated browser pipeline. It recorded one
  raw-hand registration, nine Prepare jobs, nine training runs, seven checkpoints, four evaluation jobs
  across five attempts and two saved reports. These totals include fault injection, cache and retry
  cases. Both reports and the unchanged training bundles were verified again after inference.
- **Reuse.** The [integrated check](https://github.com/peterbucci/signlab-platform/actions/runs/51367469983/job/158703331179)
  covers registration through two frozen reports, recovery and a seed change with no new extraction or
  preprocessing.
- **Windows startup.** In regular non-admin PowerShell, the operator confirmed Docker's Linux engine, an
  API and PostgreSQL returning `ok`, and all five services healthy. The Datasets page showed **Connect
  this browser**. This was a startup check only. The end-to-end run above ran in Linux CI.
- **Earlier Windows failure.** Docker Desktop startup had timed out, and a restricted verification shell was
  denied access to the engine pipe and WSL. That limit belonged to the restricted shell, not to the
  application.

## Acceptance map for #110

Run `python tools/studio.py check` with the [browser
checks](../how-to/run-checks.md#add-the-browser-checks) to repeat this.

| Criterion | Test and expected evidence |
| --- | --- |
| 1. Create and resume | [Intake](../../apps/studio/browser/intake.mjs) and [Model](../../apps/studio/browser/model.mjs) exercise naming, revision controls, drafts, saved versions and reopening. The overview keeps completed milestones separate from the latest attempt. |
| 2. Pin and reuse | [Prepare](../../apps/studio/browser/prepare.mjs) and Model check plan compatibility, explicit cache reuse and v1 rejection. [Train](../../apps/studio/browser/train.mjs) verifies the same processed ID after returning to v2. |
| 3. Submit and recover | Train and [Evaluate](../../apps/studio/browser/evaluate.mjs) cover interrupted workers, bounded retry, explicit cancellation, terminal failure, preserved outputs, duplicate keys, refresh, API restart and denied access. |
| 4. Duplicate and compare | Model and Train change the architecture without recomputing features. Evaluate duplicates the original after successful scoring and changes only the seed. Compare persisted reports on the same unseen groups. |
| 5. Complete and register | [SQL assertions](../../tests/catalog_score.sql) check independent job, attempt, version, report and artifact counts. The duplicate adds one fit and one successful evaluation, zero extraction and zero Prepare jobs. No intermediate download or upload. |

No checkpoint is included. Scores verify execution only.
