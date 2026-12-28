# SignLab · approved product design

> **Public design reopened on 2026-12-22.** Preserve this Version 2 record and the Studio decision. The [website redesign plan](portfolio-redesign.md) supersedes the previous public layout and walkthrough requirements. Public implementation and publication await separate decisions.

**Version 2 approved on 2026-12-22 · [#109](https://github.com/peterbucci/signlab-platform/issues/109)**

The owner approved the two applications, waveform identity, navigation, experiment lifecycle, independent resources and service boundaries. This records the UX contract. Production integration, hosting, model qualification and retirement each require their own evidence.

## Review the exact designs

Download [SignLab-Public-v2.html](../design/v2/SignLab-Public-v2.html) and [SignLab-Studio-v2.html](../design/v2/SignLab-Studio-v2.html) from the repository and open locally in a browser. They are offline design records outside both application builds. Keep them out of deployment artifacts. Use fictional names. The prototypes use illustrations, timers, example registries and browser storage. They perform no camera capture, training or actual registration. Only the reviewed #100 aggregates represent measured comparison results.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Public | 33,062 | `29265c287f83b5c2d6de373a5434f5f71d457d1b266fac2245447fcd775d2674` |
| Studio | 70,810 | `3bc757cff2669ed11077d6b0ff45afb2eb9dd2597d7fe70e98b5116233b91a47` |

On platform baseline `1667cddd58c915dc68d81090f394c03cb55ca0c3`, review covered 24 routes at 320, 360, 768 and 1440 px. Chromium and axe reported no automated violations or horizontal page overflow across 96 checks. Walkthroughs at 390 and 1440 px exercised keyboard entry, reloading running jobs, retry, permissions, branching, exchange and compare. Device, screen reader, hardware and live accuracy qualification remain separate. Preserve the unpublished sidebar revision `afd3437` as provenance. Version 2 supersedes its navigation and the first prototypes, while keeping the study grid introduced by #107.

## Information architecture

| Surface | Navigation and responsibility |
| --- | --- |
| Public SignLab | Overview introduces the end-to-end ML platform. Studio shows a clearly labeled storyboard pending an approved video with captions and transcript. Demo teaches the illustrated landmark sequence. Engineering explains reproducibility, implementation and plans. Research compares reviewed aggregates. About gives context and limits. No private routes, camera request, weights or service dependency. |
| Studio workspace | **Experiments** opens the active experiment with a next action and links to all saved work. **Jobs & lineage** follows attempts and inputs. **Compare** switches between workspace records and study evidence. Compare two or three in the prototype. Preserve the four-run historical comparison requirement in #30. |
| Inside one experiment | Dataset → Extract → Prepare → Model → Train → Evaluate → Register. Show prerequisites and unavailable inputs, active version, job progress and recovery. Keep full feature controls, previews and split safeguards. Reuse compatible outputs by ID. Imports and exports remain optional. |
| Studio resources | Datasets shows versions, usage and compatible streams. Model registry exposes input contracts, provenance, qualification and available actions. Camera lab offers Live recognition, Accuracy test, Record & annotate, Saved attempts and help. An existing approved private model is sufficient to start a test. |
| Reference | Research retains the architecture, landmark and model-by-input studies, cohort controls, per-sign recall, confusion, timing and archive access. Design notes explains the preview and need not become a production route. |

The two builds share visual tokens, control behavior, accessible fields, navigation primitives and chart conventions. Keep public evidence generation separate from private clients and state. Provide keyboard and narrow-screen navigation, visible focus, text status, motion controls, semantic tables and permission recovery. Never silently redirect a visitor into Studio.

## What owns what

| Entity | Identity and lifetime | Boundary |
| --- | --- | --- |
| Experiment | A named investigation with its own ID. Rename without changing identity. Save a new revision or fork when an input, model or seed changes. | References versioned inputs, settings, attempts and outputs. A fork preserves the original and reuses only compatible work. |
| Dataset version | An immutable manifest with source, rights, grouped split references, label order, hashes and lineage. A new collection or transformation yields a new version. | Many experiments can reference it. Track raw recordings, landmark streams and derived features separately. Changing classifiers alone does not re-extract data. |
| Execution job | A request ID with typed inputs, idempotency key, bounded resource limits and durable events. Each retry has a distinct attempt. A training run identifies its config, seed, code and environment. | A run can have multiple attempts. A sweep groups runs. Preserve failed attempts and fence stale writers. Only verified outputs become selectable. A historical running row cannot dispatch work. |
| Registered model | An immutable version relating checkpoint, input and label contracts, evaluation evidence, hashes, compatibility and allowed use. | Registration does not imply permission for live or public use. Keep unqualified entries visible with reasons. An approved private bundle may serve many sessions, independently of the active experiment. |
| Camera testing session | A session ID pins the exact bundle version, protocol, attempt sequence and scoring context. An experiment association is optional. | Changing models stops the preview and switches histories. Separate permission to use a camera, retain a recording, persist derived coordinates and share feedback. Preserve no-sign controls and distinguish misses, false activations and wrong labels. |

**Evidence.** Validation informs checkpoint choice. Independent evaluation uses a frozen candidate and separately authorized unseen data. Camera accuracy includes tracking and timing. Use separate denominators and display missing measurements. Block rankings across incompatible splits and label orders. The [comparison](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md) found a 97.79% matched validation tie for the two Mamba paths across 693 clips and three seeds. Its image-path lead over CNN + Transformer was two predictions out of 2,079 and sensitive to signer omission. Keep independent clips sealed and live defaults unchanged.

**Services.** Existing CLI and private file verification remain usable. In the proposed stack FastAPI validates requests and serves metadata. PostgreSQL owns identities, immutable references, attempts, leases and ordered events. Python workers execute stage functions also callable from the CLI. Private storage owns bytes and verifies hashes. MediaPipe and ONNX browser workers operate independently of training load. No per-frame API or database access. Reconnect by cursor, check existing IDs before retry, preserve previous results on failure and report missing inputs without silently substituting a file.

## Acceptance walkthrough for implementation

1. Start from Datasets → Five signs v3. Name a new experiment, confirm derivation rights and reuse the verified landmarks. Change a feature and check the source stays fixed.
2. Configure custom seeds 13, 21 and 34. Check duplicate rejection, per-seed progress, reload and retained checkpoint IDs. Evaluate a frozen version before registration.
3. Open Tracking recovery. Reconnect a missing input and retry a failed job. Check the previous attempt and successful artifacts remain visible.
4. Open Model registry and launch a private bundle directly. Mark two guided attempts, switch models and return. The active experiment and separate session history must survive.
5. Compare the two baselines with the new run. Inspect #100 separately. Fork a completed configuration, export a recipe and verify invalid imports cannot affect prior work.

See the [workflow inventory](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-workflow-inventory.md), [service architecture](architecture.md), [development baseline](../how-to/set-up-development.md) and [delivery sequence](../ROADMAP.md).
