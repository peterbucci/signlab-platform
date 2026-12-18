# Conversion roadmap

[GitHub Issues](https://github.com/peterbucci/signlab-platform/issues) define scope, dependencies and acceptance criteria. The [private GitHub Project](https://github.com/users/peterbucci/projects/9) tracks priority, estimates and status. Keep participant data out of both.

Build on the [on-device demo](../apps/demo/README.md) by [measuring the full recognition path](https://github.com/peterbucci/signlab-platform/issues/13) and [replaying missed gestures](https://github.com/peterbucci/signlab-platform/issues/15) before building a full dashboard. Recheck detection after each integration.

## Milestones

| Gate | Deliverable | Evidence required |
| --- | --- | --- |
| M0 | Protect the archive | All run IDs reconcile. The resolver handles a moved source and the restore drill is repeatable. |
| M1 | Prove the live loop | A verified development bundle works offline after loading. Timing and recognition outcomes are measured together. |
| M2 | Separate the services | Browse historical results in Studio during a worker restart. Show exactly one durable result. |
| M3 | Reproduce an experiment | Complete extraction, grouped splitting, training and a cancellable multi-seed sweep on approved inputs. |
| M4 | Replace the dashboards | Use all analysis and feedback workflows without processing hidden views. Meet dashboard budgets. |
| M5 | Qualify and cut over | Demonstrate detection under contention, clean setup, recovery and rollback. Record supported devices and publication limits. |

## Prerequisites and release decisions

- **Archive and demo** can proceed in parallel. [Verify all 464 runs](https://github.com/peterbucci/signlab-platform/issues/8) and [inventory the existing workflows](https://github.com/peterbucci/signlab-platform/issues/9). Keep the original applications and their source storage available during the transition.
- **Studio and services** start with the workflow inventory. Verify the archive before [importing it into PostgreSQL](https://github.com/peterbucci/signlab-platform/issues/19). Keep the [offline catalog](../experiments.html) for recovery even after [Studio can browse historical runs](https://github.com/peterbucci/signlab-platform/issues/22).
- **Experiments and analysis** need [durable jobs](https://github.com/peterbucci/signlab-platform/issues/20), [reproducible input preparation](https://github.com/peterbucci/signlab-platform/issues/4) and [training](https://github.com/peterbucci/signlab-platform/issues/5). [Compare results](https://github.com/peterbucci/signlab-platform/issues/30) only after checking dataset, split and label compatibility.
- **Landmark extraction** has a [record of alternative detectors](LANDMARK_ALTERNATIVES.md) with the recognition errors that would justify testing each one, the trade-offs and the evidence needed to change the baseline.
- **Model selection** uses [seven verified classifier graphs](ARCHITECTURES.md) on one [v2 feature cache](FEATURE_PLANS.md). The [comparison protocol](ARCHITECTURE_COMPARISON.md) and [validation results](ARCHITECTURE_RESULTS.md) define the reference for [#76](https://github.com/peterbucci/signlab-platform/issues/76) and the shortlist for [#100](https://github.com/peterbucci/signlab-platform/issues/100).
- **Landmark inputs** use the [frozen protocol](LANDMARK_STUDY.md) and [paired results](LANDMARK_RESULTS.md) to decide which wrist trajectories merit a model comparison. Studio shows coverage for all ten plans, including the seven with too few usable clips.
- **Models and inputs** cross the three classifiers with all three usable feature plans under a [frozen design](CROSS_STUDY.md). The [paired results](CROSS_RESULTS.md) nominate candidates for [browser testing](https://github.com/peterbucci/signlab-platform/issues/77) and identify remaining errors for [the face tracking decision](https://github.com/peterbucci/signlab-platform/issues/78).
- **Browser model trials** start with the [single-hand Dense v2 comparison](BROWSER_CANDIDATE.md). Keep the original default while measuring changes to recognition and responsiveness separately.
- **Recognition under load** needs both an [isolated benchmark](https://github.com/peterbucci/signlab-platform/issues/17) and a [repeat with training and dashboard activity](https://github.com/peterbucci/signlab-platform/issues/34). Follow the [performance protocol](PERFORMANCE.md) for latency and detection quality.
- **Cutover** requires [recovery and rollback](https://github.com/peterbucci/signlab-platform/issues/35) and a [verified release record](https://github.com/peterbucci/signlab-platform/issues/36). Keep the [model distribution decision](https://github.com/peterbucci/signlab-platform/issues/33) separate. Missing rights or quality evidence blocks public model promotion.

## Project workflow

Move a story to **Ready** when its prerequisites and fixtures are available. Mark it **In Progress** during implementation and **Done** after reviewing the linked change, failure case and evidence. Close each epic against its exit criteria. Prioritize work that protects the data, timing, recognition quality and critical path.

## Scope of the first release

Local operation, a separate static demo and exportable research history come first. Hosted accounts, distributed training and WebGPU require separate evidence of need.
