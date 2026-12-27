# SignLab documentation

Guides are sorted by what you need: a lesson, steps for a task, facts to look up or the reasoning
behind a choice. The Studio stage guides are still directly under `docs/` while they are being
updated.

## Tutorials

- [Take a first look at SignLab](tutorials/first-look.md)
- [Train your first model on synthetic data](tutorials/train-a-synthetic-model.md)

## How-to guides

**Set up and check**

- [Set up a development checkout](how-to/set-up-development.md)
- [Run the private Studio stack](STACK.md)
- [Run Studio as a Windows desktop app](how-to/run-the-desktop-app.md)
- [Review the desktop interface](how-to/review-the-desktop-app.md)
- [Run the checks](how-to/run-checks.md)

**Work in Studio**

- [Create an experiment and add a dataset](INTAKE.md)
- [Prepare features](PREPARE.md)
- [Configure a model](MODEL_STAGE.md)
- [Train a saved configuration](TRAIN.md)
- [Evaluate and register](STUDIO_EVALUATION.md)
- [Monitor and recover jobs](how-to/monitor-and-recover-jobs.md)

**Work with data and models**

- [Extract hands and pose from video](how-to/extract-landmarks.md)
- [Build a feature batch](how-to/build-feature-batches.md)
- [Train with the worker](how-to/train-with-the-worker.md)
- [Index a reviewed artifact version](how-to/use-reviewed-sources.md)
- [Back up and restore the catalog](how-to/back-up-the-catalog.md)
- [Use the experiment archive](how-to/use-the-experiment-archive.md)

**Test recognition**

- [Turn on local recognition](how-to/enable-local-recognition.md)
- [Test recognition accuracy](how-to/test-recognition-accuracy.md)
- [Record and annotate sessions](how-to/record-and-annotate-sessions.md)
- [Replay saved gestures and sessions](how-to/replay-saved-gestures.md)
- [Benchmark the browser](how-to/benchmark-the-browser.md)
- [Qualify a browser and device](how-to/qualify-a-device.md)

## Reference

- [Local commands](reference/commands.md) and [application routes](reference/routes.md)
- [Catalog](reference/catalog.md), [jobs and events](reference/jobs.md) and [Studio training](reference/studio-train.md)
- [Feature plans](reference/feature-plans.md) and [landmark streams](reference/landmark-streams.md)
- [Classifiers](reference/classifiers.md) and [training inputs](reference/training-inputs.md)
- [Recognition behavior](reference/recognition.md) and [recognition reports](reference/recognition-reports.md)
- [Session manifests](reference/session-manifests.md)
- [Performance and gesture detection](reference/performance.md)

## Explanation

- [Architecture](explanation/architecture.md)
- [Approved product design](explanation/product-design.md)
- [Landmark detector alternatives](explanation/landmark-detectors.md)
- [Roadmap](ROADMAP.md)

## Research

Each study has a protocol, written to be repeated, and a results report. All of them use
development data and do not establish accuracy for new signers.

| Question | Protocol | Results |
| --- | --- | --- |
| Does correcting wrist centering help? | [Protocol](research/centering-protocol.md) | [Results](research/centering-results.md) |
| Should another classifier replace Dense + Attention? | [Protocol](research/classifiers-protocol.md) | [Results](research/classifiers-results.md) |
| Which landmarks help? | [Protocol](research/landmarks-protocol.md) | [Results](research/landmarks-results.md) |
| Does the best classifier change with the input? | [Protocol](research/classifiers-by-inputs-protocol.md) | [Results](research/classifiers-by-inputs-results.md) |

- [PopSign dataset selection and credit](research/popsign-dataset.md)
- [Dense + Attention v2 browser trial](research/browser-candidate.md)
- [Fields approved for the public study export](research/public-study-export.md)

## Records

Dated evidence kept for recovery and audit. Apart from links, leave these as written.

- [Migration and evidence preservation](records/migration.md)
- [Stabilization and recovery, 2026-12-22](records/2026-12-22-stabilization.md)
- [Workflow inventory, 2026-12-22](records/2026-12-22-workflow-inventory.md)
- [Archive verification, 2026-12-22](records/2026-12-22-archive-check.md)
- [Performance history](records/performance-history.md)
