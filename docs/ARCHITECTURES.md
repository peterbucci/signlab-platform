# Seven classifiers for the same hand movements

Each architecture consumes the same 30 × 126 array from [feature plan A](FEATURE_PLANS.md).
It contains 63 positions and 63 velocities from one hand. Each model predicts Hello, No,
Please, Thank you and Yes in that order. These are fresh fits. The archived models, browser
catalog and local default stay unchanged.

The verification below answers whether each graph trains, reloads, reacts to row order and
exports correctly. The [controlled comparison](research/classifiers-protocol.md) measures
[recognition quality](research/classifiers-results.md) on development data. The synthetic scores
cannot rank the models.

## What the models compute

| Preset ID | Temporal operation | Reads later rows in encoder | Clip readout | Trainable parameters |
| --- | --- | --- | --- | ---: |
| `dense-459-v1` | Two 128-unit GELU projections per row | No | Learned weighted sum | 34,054 |
| `tcn-439-v1` | Four causal convolutions, dilations 1, 2, 4, 8 | No | Mean | 198,021 |
| `lstm-417-v1` | Two forward 128-unit LSTMs | No | Learned weighted sum | 262,918 |
| `cnn-transformer-v1` | Centered three-row convolution, then full self-attention | Yes | Mean | 58,181 |
| `transformer-v1` | Linear projection and full self-attention | Yes | Mean | 42,053 |
| `mamba-v1` | Left-padded depthwise convolution and selective state update | No | Mean | 23,957 |
| `gru-v1` | One forward 96-unit GRU | No | Final state | 64,997 |

**All seven require a complete clip and dense input.** Even causal encoders receive features
resampled and normalized over the whole clip. No model accepts masked rows, fills missing
values with zeros, keeps state across clips or exposes a streaming classification interface.
The Transformer defaults use 64 channels, four heads, one pre-normalized block, 128 hidden
feedforward units, residual dropout of 0.1 and fixed sine/cosine positions.

[Registry](../services/worker/src/signlab_worker/training/registry.py) ·
[Reference graphs](../services/worker/src/signlab_worker/training/graphs.py) ·
[Encoders and GRU](../services/worker/src/signlab_worker/training/encoders.py) ·
[Selective scan](../services/worker/src/signlab_worker/training/selective.py)

### Why run 459 can ignore row order

The archive called this family `mamba`. Run 459 is **Dense + Attention**. It transforms
each row independently, scores the transformed row and normalizes the scores across time.
Permuting those rows also permutes their weights. Summing the weighted rows gives the same
result up to floating-point rounding. The velocity columns still encode changes between
successive observations. Reversing a raw recording and recomputing velocities is a different
experiment from reordering already processed rows.

The registry accepts only versioned IDs. It rejects the bare historical key, unknown options
and overrides on the three fixed references. The original [desktop study](research/centering-results.md)
keeps its own three names and paired initialization. A new architecture run has no input for
an old checkpoint or shared weights.

### What makes the Mamba preset selective

This CPU implementation uses the real-valued recurrence from Gu and Dao's
[Mamba paper](https://arxiv.org/abs/2312.00752) and the authors'
[reference scan](https://github.com/state-spaces/mamba/blob/main/mamba_ssm/ops/selective_scan_interface.py)
and [Mamba-1 block](https://github.com/state-spaces/mamba/blob/main/mamba_ssm/modules/mamba_simple.py).
For channel input `u`, each frame determines a positive step `dt` and write and read vectors
`B` and `C`. The diagonal dynamics are `A = -exp(log_A)`. Every clip starts at zero.

```text
state = exp(dt * A) * previous_state + dt * B * u
readout = dot(C, state) + D * u
```

The block applies a SiLU gate to this readout, projects back to the residual width and adds
the input. The default uses width 48, expansion 2, state size 8, kernel size 4, step rank 4
and one block. It uses TensorFlow's scan and requires no CUDA extension. An unavailable
implementation is reported explicitly. It never substitutes the historical model.

[State tests](../services/worker/tests/test_selective.py) compare the scan to an independent
scalar loop on a fixed sequence with changing steps, writes and reads. They also check gradients,
state sizes, expansion, causality, zero initialization and independence across calls and clips.
The checks cover the recurrence and this classifier implementation. They make no claim of
checkpoint compatibility with another library.

## Reproduce the checks

From `services/worker` in PowerShell, use Python 3.12 and uv 0.12.6. Choose a fresh private
output outside Git. No downloads of recordings or pretrained models are required.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$check = Join-Path $env:LOCALAPPDATA ("SignLab\architectures-" + [guid]::NewGuid())
uv run --locked python -m signlab_worker.training verify-architectures --output $check
Get-Content "$check\run.json" -Raw | ConvertFrom-Json | Select-Object status, scope, train_count, validation_count
```

The [verification command](../services/worker/src/signlab_worker/training/verification.py)
audits one deterministic synthetic split, publishes one version through the feature cache
and runs a single optimizer step on 15 examples per model with seed 42. It verifies changed
weights, reloads each checkpoint in safe mode, checks the graph summary and tests five
validation clips. Only a summary remains. The temporary features, checkpoints and exports
are discarded. See [end-to-end tests](../services/worker/tests/test_architecture_runs.py).

### Support and observed results

Maximum absolute differences in predicted probabilities from the locked CPU run are shown
below. The order probe reverses the 30 feature rows after extraction. It uses a 0.00001
threshold to distinguish rounding from a response to this particular permutation.

| Preset | CPU step | Keras reload error | CPU SavedModel error | Reversed rows | New browser export |
| --- | --- | ---: | ---: | ---: | --- |
| Dense + Attention | Pass | 0 | 2.98e-8 | 5.96e-8 | Offline only |
| Causal TCN | Pass | 0 | 8.94e-8 | 0.351 | Offline only |
| LSTM | Pass | 0 | 0 | 0.0218 | Offline only |
| 1D CNN + Transformer | Pass | 0 | 5.96e-8 | 0.0872 | Offline only |
| Transformer | Pass | 0 | 5.96e-8 | 0.0279 | Offline only |
| Mamba | Pass | 0 | 2.98e-8 | 0.00434 | Offline only |
| GRU | Pass | 0 | 0 | 0.268 | Offline only |

Keras reload requires absolute error at most 0.000001. The [SavedModel check](../services/worker/src/signlab_worker/training/export_check.py)
requires finite normalized probabilities, an identical winning class and absolute error at most
0.00001 after loading the CPU serving signature. A fresh Python process loading a Mamba Keras
file must first import `signlab_worker.training.selective` to register the custom layer.
The SavedModel serving signature needs no custom Python layer. Existing desktop ONNX exports
and the [reviewed Dense browser candidate](research/browser-candidate.md) retain their own checks.
New browser trials belong to [#77](https://github.com/peterbucci/signlab-platform/issues/77).

## Train one versioned preset

Follow the [synthetic feature walkthrough](FEATURE_PLANS.md) to create `$root`, `$source`,
`$pin` and `$job`. Use a separate output for every fit. The worker accepts a published v2
cache and a verified split. Changing the model leaves the feature version untouched.

```powershell
$batch = uv run --locked python -m signlab_worker.features build @job | ConvertFrom-Json
uv run --locked python -m signlab_worker.training train-cached --manifest $source --split groups-1 --receipt "$root\audit\inputs\split.json" --split-sha256 $pin --store "$root\store" --dataset-version $batch.version --preset cnn-transformer-v1 --seed 42 --epochs 1 --output "$root\cnn"
```

Use `--architecture` with a private settings JSON file in place of `--preset` to override
supported dimensions, for example `{"id":"mamba-v1","state_size":12,"expansion":3}`.
The [shared contract](../packages/contracts/src/signlab_contracts/architectures.py) fills in
defaults. The [generated presets, schema and TypeScript](../packages/contracts/architectures/)
give Studio the expanded settings. Regenerate with `python -m signlab_contracts.architectures`
using the same Python path. The worker rejects duplicate fields, invalid dimensions, incompatible
features, a different vocabulary order, split changes and a cache from another recipe.

A successful single fit saves private `best.keras` and `run.json`. The run records the input
contract, split and dataset versions, resolved settings, graph identity, trainable count,
layer settings, optimizer, history and reload checks. Keep these files outside the repository.
A graph digest describes the architecture. Different fitted weights have separate checkpoint
digests. Neither is an accuracy claim.
