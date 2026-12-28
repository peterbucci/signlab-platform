# Classifiers

The worker has seven versioned architectures and three older desktop recipes. To use them, see
[Train or verify an architecture](../how-to/train-with-the-worker.md). To see how they did, see the
[comparison](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-results.md).

Each one reads the 30 × 126 array from [feature plan A](feature-plans.md) and predicts Hello, No, Please,
Thank you and Yes, in that order.

## Architectures

| Preset ID | Temporal operation | Reads later rows in encoder | Clip readout | Trainable parameters |
| --- | --- | --- | --- | ---: |
| `dense-459-v1` | Two 128-unit GELU projections per row | No | Learned weighted sum | 34,054 |
| `tcn-439-v1` | Four causal convolutions, dilations 1, 2, 4, 8 | No | Mean | 198,021 |
| `lstm-417-v1` | Two forward 128-unit LSTMs | No | Learned weighted sum | 262,918 |
| `cnn-transformer-v1` | Centered three-row convolution, then full self-attention | Yes | Mean | 58,181 |
| `transformer-v1` | Linear projection and full self-attention | Yes | Mean | 42,053 |
| `mamba-v1` | Left-padded depthwise convolution and selective state update | No | Mean | 23,957 |
| `gru-v1` | One forward 96-unit GRU | No | Final state | 64,997 |

**All seven need a complete clip.** The features are resampled and normalized over the whole clip, so none
of them can classify a live stream row by row. They do not accept masked rows.

`dense-459-v1` ignores the order of the rows. It scores each row on its own and adds the weighted results.
The velocity columns still carry motion.

`mamba-v1` implements the selective scan from the [Mamba paper](https://arxiv.org/abs/2312.00752) in
TensorFlow, for CPU. It is not compatible with checkpoints from other libraries. The archive also has a
`mamba` family, but those models are dense networks, so the worker rejects that bare name.

Code: [registry](../../services/worker/src/signlab_worker/training/registry.py),
[reference graphs](../../services/worker/src/signlab_worker/training/graphs.py),
[encoders and GRU](../../services/worker/src/signlab_worker/training/encoders.py) and
[selective scan](../../services/worker/src/signlab_worker/training/selective.py).

## Architecture settings

`--architecture` accepts a private JSON file in place of `--preset`, for example
`{"id":"mamba-v1","state_size":12,"expansion":3}`. The three numbered references (`dense-459-v1`,
`tcn-439-v1` and `lstm-417-v1`) are fixed and accept no changes.

The [shared contract](../../packages/contracts/src/signlab_contracts/architectures.py) fills in defaults,
and the [generated files](../../packages/contracts/architectures) list them. Regenerate those with
`python -m signlab_contracts.architectures`. The worker rejects invalid dimensions, incompatible features, a
different label order, a changed split and a cache from another recipe.

## Desktop recipes

The `train` and `compare` commands use three presets rebuilt from the desktop archive. They are new code,
with no historical weights or data.

| Preset | Archive record | Historical seed | Effective graph | Parameters |
| --- | --- | ---: | --- | ---: |
| `dense-459` | `run-000459` | 42 | Two 128-unit GELU layers with LayerNorm (epsilon 1e-5), attention | 34,054 |
| `tcn-439` | `run-000439` | 44 | Four causal 128-channel ReLU convolutions, width 3, dilations 1/2/4/8, LayerNorm, residuals on blocks 2–4, temporal mean | 198,021 |
| `lstm-417` | `run-000417` | 44 | Two forward 128-unit LSTMs with input and post-layer dropout 0.2, attention | 262,918 |

All use Adam at 0.0003, sparse categorical cross-entropy and shuffled batches of 32, with no clipping or
weight decay. Supply a seed in [0, 2³² − 1]. The default is 30 epochs, and you can lower it. Training stops
after eight epochs without improvement and keeps the earliest epoch with the best validation accuracy.

Do not expect the historical weights. The original training used an ungrouped split, a different processing
order and older libraries. The presets follow `src/core/training/pipeline.py` and
`frontends/modeler/sweeps/runner.py` at the original revision in the
[migration inventory](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md).
