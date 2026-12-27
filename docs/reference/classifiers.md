# Classifiers

The worker supports seven versioned architectures and three older desktop recipes.

- [Train or verify an architecture](../how-to/train-with-the-worker.md)
- [Compare their recognition results](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-results.md)

Each architecture consumes the same 30 × 126 array from [feature plan A](feature-plans.md).
It contains 63 positions and 63 velocities from one hand. Each model predicts Hello, No,
Please, Thank you and Yes in that order. These are fresh fits. The archived models, browser
catalog and local default stay unchanged.

## What each preset computes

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

[Registry](../../services/worker/src/signlab_worker/training/registry.py) ·
[Reference graphs](../../services/worker/src/signlab_worker/training/graphs.py) ·
[Encoders and GRU](../../services/worker/src/signlab_worker/training/encoders.py) ·
[Selective scan](../../services/worker/src/signlab_worker/training/selective.py)

### Why run 459 can ignore row order

The archive called this family `mamba`. Run 459 is **Dense + Attention**. It transforms
each row independently, scores the transformed row and normalizes the scores across time.
Permuting those rows also permutes their weights. Summing the weighted rows gives the same
result up to floating-point rounding. The velocity columns still encode changes between
successive observations. Reversing a raw recording and recomputing velocities is a different
experiment from reordering already processed rows.

The registry accepts only versioned IDs. It rejects the bare historical key, unknown options
and overrides on the three fixed references. The original [desktop study](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-results.md)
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

[State tests](../../services/worker/tests/test_selective.py) compare the scan to an independent
scalar loop on a fixed sequence with changing steps, writes and reads. They also check gradients,
state sizes, expansion, causality, zero initialization and independence across calls and clips.
The checks cover the recurrence and this classifier implementation. They make no claim of
checkpoint compatibility with another library.

## Architecture settings

`--architecture` accepts a private settings JSON file in place of `--preset`, for example
`{"id":"mamba-v1","state_size":12,"expansion":3}`.

The [shared contract](../../packages/contracts/src/signlab_contracts/architectures.py) fills in
defaults. The [generated presets, schema and TypeScript](../../packages/contracts/architectures)
give Studio the expanded settings. Regenerate with `python -m signlab_contracts.architectures`
using the same Python path. The worker rejects duplicate fields, invalid dimensions, incompatible
features, a different vocabulary order, split changes and a cache from another recipe.

A successful single fit saves private `best.keras` and `run.json`. The run records the input
contract, split and dataset versions, resolved settings, graph identity, trainable count,
layer settings, optimizer, history and reload checks. Keep these files outside the repository.
A graph digest describes the architecture. Different fitted weights have separate checkpoint
digests. Neither is an accuracy claim.

## Desktop recipes

The original `train` and `compare` commands use three presets rebuilt from the desktop archive.

The [migration inventory](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md) identifies the original desktop revision
`0e630168727e0d526a1f040ce912db26c1cefc72`. Reviewed the builder, optimizer, callbacks and
fit loop in `src/core/training/pipeline.py` (Git blob `22bd47dd1dcec88936babb64da7bcca13e02864b`),
seed handling in `frontends/modeler/sweeps/runner.py` (blob `de343439c5cde2d959f085040bdaf6eb8434bb04`),
the three archived settings, and the layer configurations and connections in the corresponding
private checkpoint metadata. This is a fresh implementation. No historical code directory,
weights, run output, or training data is distributed with the worker.

| Preset | Archive record | Historical seed | Effective graph | Parameters |
| --- | --- | ---: | --- | ---: |
| `dense-459` | `run-000459` | 42 | Two 128-unit GELU layers with LayerNorm (epsilon 1e-5), attention | 34,054 |
| `tcn-439` | `run-000439` | 44 | Four causal 128-channel ReLU convolutions, width 3, dilations 1/2/4/8, LayerNorm, residuals on blocks 2–4, temporal mean | 198,021 |
| `lstm-417` | `run-000417` | 44 | Two forward 128-unit LSTMs with input and post-layer dropout 0.2, attention | 262,918 |

The original dense model's registry name was `mamba`. Its builder used dense layers and its
`rms` option used ordinary LayerNorm. The TCN generated the missing fourth dilation. Attention
uses scalar tanh scores, a time-axis softmax and a weighted sum over frames. A native Keras
sum replaces the historical custom reduction to allow safe loading. Each graph consumes
30 × 126 features and ends in five softmax probabilities.

The presets fix Adam at 0.0003, sparse categorical cross-entropy, shuffled batches of 32,
no clipping and no weight decay. Only the old AdamW branch applied the recorded decay.
Supply a seed in [0, 2³² − 1]. The default budget is 30 epochs, adjustable down to one.
The earliest epoch with maximum validation accuracy wins. Stop after eight consecutive
epochs without improvement. Training explicitly shuffles indices using a seeded NumPy
generator and processes bounded batches, including the final partial batch.

The original training loop used an ungrouped split and smoothed before selecting frames.
This worker requires an explicit development split and interpolates before smoothing for
both v1-live and v2. Historical training used TensorFlow 2.20 and Keras 3.13.0. The current
lockfile controls the new runtime. Do not expect identical historical weights or treat
these runs as evidence for a gain from wrist centering. That comparison belongs to
[the paired experiment](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-protocol.md). Run `compare --audit-only` to check
eligibility and freeze the protocol. Run `compare` with a new output directory for all nine
matched pairs and optional independent replay. If a reviewed session arrives later,
use [signlab_worker.centering_replay](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-protocol.md#replay-a-completed-validation-study)
to verify and score the saved checkpoints without repeating the fits.
