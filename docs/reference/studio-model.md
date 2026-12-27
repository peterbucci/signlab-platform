# Studio model configurations

Which classifiers and settings Studio's Model stage accepts, and what a saved version records. For the
steps, see [your first Studio experiment](../tutorials/first-studio-experiment.md) or
[try another model](../how-to/change-an-experiment.md#try-another-model). [Classifiers](classifiers.md)
explains how each one works.

## Supported graphs and schedules

Studio uses the [generated #98 schema](../../packages/contracts/architectures/schema.json),
its expanded presets and the [worker registry](classifiers.md). Parameter estimates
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
[Dense candidate](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md) has its own evidence.

The [validated loop](../../services/worker/src/signlab_worker/training/fit.py) uses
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

[Migration 009](../../packages/storage/migrations/009_model_stage.sql) adds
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

The [feature contract](../../packages/contracts/src/signlab_contracts/features.py)
preserves group order, hand roles, references and the gap and age policy. Richer
groups remain available for inspection in Prepare. They use timestamp alignment,
ordered concatenation and explicit validity masks. The #76/#100 richer comparison
added four normalized motion channels and a joint validity indicator to the
126 base channels. The study fitted statistics on observed training rows only.
A masked 130-channel Prepare output cannot substitute for that 131-channel study
input. There is no zero fill, mask removal or unreviewed adapter in this editor.

## Grouping and handoff to training

Preserve #25's frozen
signer, session and recording grouping before exclusions. Display the receipt and
counts read-only. For sources with multiple clips per recording, require reviewed
parent identities and membership before opening training. Never turn a missing
session into a synthetic group. The reviewed PopSign signer-only exception stays
provider-specific and outside this Studio route. The independent set stays sealed.

[Managed training](studio-train.md) resolves a specific saved configuration and the current verified
Prepare receipt for its exact input. Recheck current permission, compatibility, split, ordered
examples, implementation and actual artifact bytes. Pass canonical order and split bytes to
[validate_settings](../../services/worker/src/signlab_worker/training/studio.py) and validate
decoded tensors with the registry. Reject any change before enqueue and at worker intake. Start with
Dense + Attention on A. Give each seed its own run ID, keep lease attempts distinct and use #21 for
recovery. A rerun must need only verified processed inputs and metadata, with no MediaPipe
invocation. Persist completed epochs per attempt. Publish only verified checkpoints.
