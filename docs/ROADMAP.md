# Conversion roadmap

**First demonstration**  Pick one of the four historical desktop runs, inspect its exact settings, then run the existing ONNX candidate locally while the research API is stopped. Each has its own data contract. An old Keras checkpoint cannot simply be dropped into the browser.

Prioritize **S05** first for the demo. Start **S01** for history and **S02** for workspace migration in parallel. With one developer, finish S05, S06 and a first replay of S08 before tackling a full dashboard. Keep one implementation in progress and revisit performance after each integration.

## Milestones

| Gate | Deliverable | Evidence required |
| --- | --- | --- |
| M0 | Protect the archive | All run IDs reconcile. The resolver handles a moved source and the restore drill is repeatable. |
| M1 | Prove the live loop | A verified development bundle works offline after loading. Timing and recognition outcomes are measured together. |
| M2 | Separate the services | Browse historical results in Studio during a worker restart. Show exactly one durable result. |
| M3 | Reproduce an experiment | Complete extraction, grouped splitting, training and a cancellable multi-seed sweep on approved inputs. |
| M4 | Replace the dashboards | Use all analysis and feedback workflows without processing hidden views. Meet dashboard budgets. |
| M5 | Qualify and cut over | Demonstrate detection under contention, clean setup, recovery and rollback. Record supported devices and publication limits. |

M0 and M1 can run together. M2 can begin after the source inventory. S10 tests the candidate in isolation and under simulated contention if necessary. S27 repeats it with the actual worker and dashboard. S26 may proceed with a local-only verdict if distribution remains blocked. Never convert an unavailable quality or rights check into a passing release claim.

## Delivery sequence

```mermaid
flowchart TD
    A["S01–04 · Archive and inventory"] --> B["S11–15 · Studio and workers"]
    C["S05–10 · On-device demo"] --> D["S26 · Bundle decision"]
    B --> E["S16–21 · Reproducible jobs"]
    E --> D
    E --> F["S22–25 · Analysis and feedback"]
    C --> F
    D --> G["S27 · Detection under load"]
    F --> G
    G --> H["S28–29 · Recovery and release"]
```

The diagram shows integration points. The tables below list the exact prerequisites. The [issue definitions](../planning/backlog.json) contain each user story and its three acceptance checks.

## Project workflow

The public repository holds the issue descriptions. The private **SignLab Platform** GitHub Project holds planning fields. Keep any operational notes on the private side and keep participant information outside both. Use a board grouped by Status and a table filtered to P0 stories sorted by phase. The phase numbers express sequence, not calendar commitments.

- **Backlog** covers dependent stories and open epic trackers. Move a story to **Ready** once its prerequisites and fixture are available.
- **In Progress** means an implementation is active. Move to **Done** after reviewing a linked change, failure case and evidence. Close an epic only after checking its exit criteria.
- **P0** protects the data, timing, quality or critical path. **P1** completes a required workflow. Reserve P2 for later enhancements.
- **S** is a focused change, **M** a bounded integration, **L** a cross-component change to split before coding. These are estimates of scope.

## E1 · Preserve experiment history and connect private artifacts

Reproduce the old experiment index on a clean machine and recover local artifacts without changing their source. Keep every historical result identifiable, caveated and out of release scoring.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S01 | Verify all 464 historical experiments on a clean checkout | M0 | P0 | S | Ready |
| S02 | Inventory the old workbench and the React prototype | M0 | P0 | M | Ready |
| S03 | Resolve old checkpoints and live segments from a local mount | M0 | P0 | M | S01 |
| S04 | Protect the source and rehearse recovery | M0 | P0 | M | S01 |

## E2 · Keep gesture recognition accurate under browser load

Complete a local gesture with the training service disconnected. Prove that rendering work, slow frames and back-to-back gestures do not silently change the outcome.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S05 | Bring up the existing on-device demo with a verified local model | M1 | P0 | M | Ready |
| S06 | Measure frame gaps and gesture-end to visible-result latency | M1 | P0 | M | S05 |
| S07 | Keep the video loop independent of React rendering | M1 | P0 | M | S06 |
| S08 | Replay missed gestures with controlled delays | M1 | P0 | M | S06 |
| S09 | Handle overload and back-to-back gestures safely | M1 | P0 | M | S07, S08 |
| S10 | Qualify browser performance on representative devices | M1 | P0 | M | S09 |

## E3 · Separate the React workspace, API and training workers

Let researchers keep exploring results while jobs run, fail or restart. Give each job an auditable lifecycle and keep ML dependencies in workers.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S11 | Create independent Studio, API, worker and demo builds | M2 | P0 | M | S02 |
| S12 | Index runs and artifacts in PostgreSQL | M2 | P0 | M | S11, S01 |
| S13 | Run jobs outside FastAPI with durable leases | M2 | P0 | L | S12 |
| S14 | Stream bounded progress and reconnect after interruptions | M2 | P1 | M | S13 |
| S15 | Open historical runs from the new React workspace | M2 | P0 | M | S12, S03 |

## E4 · Move extraction and preprocessing into reproducible jobs

Replace the Streamlit Extractor, plan builder and batch runner. Preserve the identities and quality evidence needed to repeat an experiment.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S16 | Ingest an authorized dataset and extract landmarks | M3 | P1 | M | S13, S14 |
| S17 | Version preprocessing plans and verify feature parity | M3 | P1 | M | S16 |
| S18 | Prevent signer and session leakage in new experiments | M3 | P0 | M | S16 |

## E5 · Restore model building, training and sweeps

Build, submit, monitor and reproduce experiments without blocking the browser or losing unfinished work.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S19 | Build and validate versioned model configurations | M3 | P1 | M | S11, S02 |
| S20 | Submit a reproducible reference run from Studio | M3 | P1 | L | S17, S18, S19, S14 |
| S21 | Preview, budget and resume multi-seed sweeps | M3 | P1 | M | S20 |

## E6 · Bring back the Results Explorer, comparisons and feedback

Explore a historical or new run, compare results and diagnose missed gestures without paying for hidden panels.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S22 | Load individual run panels on demand | M4 | P1 | M | S15, S20 |
| S23 | Compare selected runs and drill into sweeps | M4 | P1 | M | S22, S21 |
| S24 | Review live feedback while keeping it local by default | M4 | P1 | M | S15, S08 |
| S25 | Enforce dashboard responsiveness under load | M4 | P1 | M | S23, S24 |

## E7 · Prove release readiness and rehearse rollback

Switch workflows only when the new implementation preserves experiments and browser detection quality. Qualify a model separately from shipping the application.

| Story | Work | Gate | Priority | Size | Needs |
| --- | --- | --- | --- | --- | --- |
| S26 | Validate an export and its intended release scope | M5 | P0 | M | S10, S20 |
| S27 | Prove recognition holds up during training and dashboard use | M5 | P0 | M | S10, S25, S26 |
| S28 | Rehearse cutover, restore and rollback | M5 | P1 | M | S04, S23, S24, S27 |
| S29 | Publish the verified conversion guide and release record | M5 | P1 | S | S28 |

## Scope of the first release

Local operation, a separate static demo and an exportable research history come first. Hosted multi-user accounts, a general orchestration engine, distributed training and WebGPU are follow-ups only if evidence justifies them. Keep any old application and its source storage available during the transition.
