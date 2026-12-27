# Configure a model in SignLab Studio

Model is the fourth step of [the guided experiment](explanation/product-design.md). Start with the
corrected, single-hand Dense + Attention reference. A save records a proposed graph,
training settings and an exact input. [Train](TRAIN.md) uses the saved version and registers the selected
checkpoint privately. Independent evaluation and browser release remain separate.

## Open the generated example

Use Python 3.10+ and Docker Compose v2 with a Linux engine. From the repository root run

```powershell
docker info
python tools/studio.py
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

The [stack](STACK.md) keeps its named volumes. If Docker Desktop denies access to its
Windows engine pipe, check the active context and run `docker info` in the Desktop
user's own terminal. Keep the database, results and credentials in place. A Vite
preview by itself cannot provide a paired API or save a version.

1. Connect to [Datasets](http://127.0.0.1:5180/#datasets) using the short-lived code.
   Register **Five signs development** once. These are generated numeric sequences.
   Create an experiment, choose that dataset and **Hands**, then **Save revision**
   and **Register landmarks**. Wait for 21 verified streams. This route runs the
   real raw-landmark handler without a camera, detector or participant recording.
2. In [Prepare](PREPARE.md), choose **A · Corrected desktop v2**, optionally preview Clip 1
   and **Build features**. The seven-frame example remains recorded as excluded.
   The development split has 15 eligible training clips and five validation clips.
   **Repeat build** verifies the cache and keeps the processed UUID and byte digest.
3. **Continue to Model**. Check the dataset name, prepared example counts and signs
   under **Training data**. Expand **Technical details** for preprocessing, input
   shape, normalization, the processed dataset ID and feature order. Open
   **Experiment actions → Data lineage → Input lineage** for the preparation job,
   split and artifact identifiers. Keep Dense + Attention. Under **Training settings**, choose
   12 epochs and enter `42, 43, 44`. Open **Additional training settings** to
   inspect the fixed values. Choose **Save configuration** beside **Continue to
   Train** to save the architecture and training settings with the prepared
   dataset. Reload and check that version 1 has its own ID and SHA-256.
   Open **Experiment actions → Data lineage → Model configuration** for its
   identifiers. The description below **Model architecture** explains how the
   selected model recognizes a sign. See [Supported graphs and schedules](#supported-graphs-and-schedules)
   for layer details.
4. Return to **Experiment overview**, edit the name and **Duplicate** with the
   same dataset and streams. The copy inherits a snapshot of compatible versions.
   Save seed 7. Switch to Transformer, open **Edit architecture** and try three
   attention heads with width 64. Check the inline error and use **Reset to
   defaults** before saving. Try Mamba with state size 12 under **Memory**.
   Compare the processed ID and split with the original. No jobs are needed.
5. On the original, build historical live v1. Opening Model now
   explains why even a 30 × 126 array can be incompatible. Original settings
   remain readable. Open **Experiment actions → Data lineage → Compare datasets**
   to compare the recorded builds.
   Rebuild A to return to that input. A pending preview, failure or missing file never
   silently selects an older build.

Under **Model configurations**, choose **New configuration** to start from
defaults or **Select** to load a version’s settings. If those settings already
exist for the current prepared dataset, Studio automatically selects that saved
version and enables **Continue to Train**. Studio remembers the saved selection
for this experiment revision in the current tab.

Otherwise, selecting a version from another dataset opens an editable **Draft
from version** with its architecture, epoch limit and seeds. Choose **Save
configuration** before training. Studio rechecks the current build before saving
a new version. Selecting a version never copies weights, starts a run or writes
a configuration. Reloading discards unsaved edits. Earlier versions and results
remain unchanged. Incompatible inputs stay read-only until corrected in Prepare.

**Experiment actions → Data lineage → Compare datasets** compares the originally
selected version’s build with the current build using recent Prepare history. If
either record is unavailable, Studio links to the jobs and skips the comparison.

Use `python tools/studio.py down` to stop the project and retain the saved work.

## Supported graphs and schedules

Studio uses the [generated #98 schema](../packages/contracts/architectures/schema.json),
its expanded presets and the [worker registry](reference/classifiers.md). Parameter estimates
count the classifier and trainable graph for the frozen 126-channel input and five
outputs. Settings outside those contracts are rejected. Custom values have no measured
comparison result. The three historical IDs fix their layers and allow schedule edits.

| Registry ID | Temporal behavior and pooling | Adjustable architecture settings | Preset parameters |
| --- | --- | --- | ---: |
| `dense-459-v1` | Two framewise 128-unit GELU projections with layer normalization, learned attention sum | Fixed | 34,054 |
| `tcn-439-v1` | Four causal convolutions, dilations 1/2/4/8, temporal mean | Fixed | 198,021 |
| `lstm-417-v1` | Two forward 128-unit layers with internal and external dropout 0.2, learned attention sum | Fixed | 262,918 |
| `gru-v1` | Forward GRU, final state | Width, depth, dropout | 64,997 |
| `transformer-v1` | Sinusoidal positions, full attention, temporal mean | Width, heads, feed-forward width, depth, dropout | 42,053 |
| `cnn-transformer-v1` | Centered three-frame convolution then full attention, temporal mean | Same encoder settings | 58,181 |
| `mamba-v1` | Causal depthwise convolution and genuine input-dependent selective scan, temporal mean | Width, depth, state size, expansion, kernel size, time-step rank | 23,957 |

The archive key `mamba` on run 459 names Dense + Attention. It is rejected as a
runnable ID. The original checkpoints, bindings, names and historical schedules stay
in the archive. All seven presets have offline CPU evidence. Every graph requires a
complete clip. Even causal layers receive features computed from the entire clip.
Any new browser export needs separate review under #77. The earlier
[Dense candidate](research/browser-candidate.md) has its own evidence.

The [validated loop](../services/worker/src/signlab_worker/training/fit.py) uses
Adam at 0.0003, batch size 32 and patience 8 on validation accuracy. Studio fixes
one thread and accepts 1–30 epochs and 1–8 distinct unsigned 32-bit seeds. Seed
order is significant. This policy bounds a local proposal. A configuration is
independent of any seed-specific run, job attempt, model weight or camera score.

## Input contract and persistence

The paired same-origin route is `/monitor/experiments/{revision_uuid}/model`.
GET returns the current verified binding or a reason it is unavailable, plus
immutable settings in descending version order. POST accepts architecture,
training, the Prepare job UUID, processed UUID, binding fingerprint and the last
seen ordinal. The server resolves the binding again. A bad contract returns 422.
Stale identity, an obsolete revision or a concurrent conflicting edit returns 409.
Reopen before retrying an uncertain save. An identical repeat of the latest save
returns its existing identity. Draft edits never request charts or import a graph runtime.

[Migration 009](../packages/storage/migrations/009_model_stage.sql) adds
`studio_model_version` with a revision-local ordinal and a composite reference to
`prepare_history`. Each row points to a content-addressed `model_configuration`.
The existing immutable table holds the expanded `studio-model/1` document.
An identical definition can share an ID across copies. Saving different settings
creates a different ID. Snapshot inheritance runs after Prepare inheritance.
The dispatcher can call the two Studio functions and has no direct table writes.

The binding ties the processed UUID to its managed version, artifact hash, exact
#102 plan, primary hand, stream order, time limits, feature names, shape, mask
policy, label order, permission, implementation, adapter, split receipt, eligible
sample digest and projection digest. The source digest pins the ordered stream
UUIDs and versions in `prepare_task.inputs`. No coordinates or group identifiers
are exposed. The API reads the extraction and build receipts and checks managed
bytes on open and save. Version 1 accepts little-endian float32, 30 frames of
63 ordered positions followed by 63 velocities, no mask and no fitted statistics.
Class order is hello, no, please, thank you, yes.

The [feature contract](../packages/contracts/src/signlab_contracts/features.py)
preserves group order, hand roles, references and the gap and age policy. Richer
groups remain available for inspection in Prepare. They use timestamp alignment,
ordered concatenation and explicit validity masks. The #76/#100 richer comparison
added four normalized motion channels and a joint validity indicator to the
126 base channels. The study fitted statistics on observed training rows only.
A masked 130-channel Prepare output cannot substitute for that 131-channel study
input. There is no zero fill, mask removal or unreviewed adapter in this editor.

## Verification and #27 boundary

Run the complete isolated Linux stack rehearsal with

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

[Chromium](../apps/studio/browser/model.mjs) uses the same generated input as the
[Prepare rehearsal](../apps/studio/browser/prepare.mjs). It checks a preview-only
input, reload, stale and duplicate submissions, immutable copies, all seven
architectures, local invalid edits, historical incompatibility, accessibility and
390/320 pixel layouts. [PostgreSQL assertions](../tests/catalog_prepare.sql)
check the pinned split, input order, distinct configurations and job counts.
The [test-only bridge](../tests/catalog_model.py) passes those same PostgreSQL
settings to the isolated worker over standard input. It rechecks the stored bytes
and round-trips each seed through the registry without loading Keras or TensorFlow.
The running worker has no PostgreSQL credentials.
Run `npm test` and `npm run build` in `apps/studio`, `python -m pytest -q` in
`services/api` and `python -m pytest -q tests/test_model_stage.py tests/test_prepare.py tests/test_registry.py tests/test_splits.py`
in the locked worker environment.

No new split editor is needed for the first generated run. Preserve #25's frozen
signer, session and recording grouping before exclusions. Display the receipt and
counts read-only. For sources with multiple clips per recording, require reviewed
parent identities and membership before opening training. Never turn a missing
session into a synthetic group. The reviewed PopSign signer-only exception stays
provider-specific and outside this Studio route. The independent set stays sealed.

[Managed training](TRAIN.md) resolves a specific saved configuration and the
current verified Prepare receipt for its exact input. Recheck current permission, compatibility, split, ordered examples,
implementation and actual artifact bytes. Pass canonical order and split bytes
to [validate_settings](../services/worker/src/signlab_worker/training/studio.py)
and validate decoded tensors with the registry. Reject any change before enqueue
and at worker intake. Start with Dense + Attention on A. Give each seed its own
run ID, keep lease attempts distinct and use #21 for recovery. A rerun must need
only verified processed inputs and metadata, with no MediaPipe invocation.
Persist completed epochs per attempt. Publish only verified checkpoints. Keep #110 open through
the full registered evaluation and a comparable fork.
