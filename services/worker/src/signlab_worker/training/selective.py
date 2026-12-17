"""Mamba-1 mixer for fixed clips on the worker's CPU TensorFlow backend.

Gu & Dao, https://arxiv.org/abs/2312.00752. The real-valued recurrence follows
selective_scan_ref in https://github.com/state-spaces/mamba/tree/main/mamba_ssm/ops.
Import this module before a safe Keras reload in a fresh process.
"""

from __future__ import annotations

import keras
import numpy as np
import tensorflow as tf
from keras import layers


@keras.saving.register_keras_serializable(package="signlab", name="SelectiveScanV1")
class SelectiveScan(layers.Layer):  # type: ignore[misc]
    """Diagonal state dynamics with input-dependent time steps, writes and reads."""

    def build(self, input_shape: list[tuple[int, ...]]) -> None:
        u, delta, b, c = input_shape
        if u != delta or b != c or u[:2] != b[:2] or len(u) != 3 or len(b) != 3:
            raise ValueError("Incompatible selective scan shapes")
        channels, states = u[-1], b[-1]
        rates = np.log(np.arange(1, states + 1, dtype=np.float32))
        self.log_a = self.add_weight(
            name="log_a", shape=(channels, states), initializer=keras.initializers.Constant(rates)
        )
        self.skip = self.add_weight(name="skip", shape=(channels,), initializer="ones")

    def call(self, inputs: list[tf.Tensor]) -> tf.Tensor:
        u, delta, b, c = inputs
        # Move time first for tf.scan. Each channel has its own decay rates and
        # skip gain. B and C are shared across channels within a single frame.
        decay = tf.exp(-delta[..., None] * tf.exp(self.log_a))
        write = (delta * u)[..., None] * b[:, :, None, :]
        sequence = (tf.transpose(decay, (1, 0, 2, 3)), tf.transpose(write, (1, 0, 2, 3)))
        # Every clip begins with zero state, even across consecutive calls.
        states = tf.scan(
            lambda h, pair: pair[0] * h + pair[1],
            sequence,
            initializer=tf.zeros_like(write[:, 0]),
        )
        return tf.einsum("tbdn,btn->btd", states, c) + self.skip * u


def build_mamba(
    *, width: int, state_size: int, expansion: int, kernel_size: int, dt_rank: int, depth: int
) -> keras.Model:
    """Build a causal mixer stack with an offline, mean-pooled prediction."""
    dimensions = (width, state_size, expansion, kernel_size, dt_rank, depth)
    if any(type(d) is not int or d <= 0 for d in dimensions):
        raise ValueError("Expected positive integer Mamba dimensions")
    if keras.backend.backend() != "tensorflow":
        raise ImportError("Mamba requires the TensorFlow backend")
    inner = width * expansion
    # Initialize softplus(dt_bias) on a deterministic log-spaced grid.
    steps = np.geomspace(0.001, 0.1, inner, dtype=np.float32)
    bias = np.log(np.expm1(steps))
    limit = dt_rank**-0.5
    inputs = keras.Input(shape=(30, 126), dtype="float32", name="input")
    x = layers.Dense(width, use_bias=False, name="embedding")(inputs)
    for i in range(depth):
        prefix = f"mamba_{i}_"
        normalized = layers.RMSNormalization(name=prefix + "norm")(x)
        u = layers.Dense(inner, use_bias=False, name=prefix + "input")(normalized)
        gate = layers.Dense(inner, use_bias=False, activation="silu", name=prefix + "gate")(
            normalized
        )
        u = layers.ZeroPadding1D((kernel_size - 1, 0), name=prefix + "left_pad")(u)
        u = layers.DepthwiseConv1D(kernel_size, activation="silu", name=prefix + "conv")(u)
        dt = layers.Dense(dt_rank, use_bias=False, name=prefix + "dt_low_rank")(u)
        delta = layers.Dense(
            inner,
            activation="softplus",
            kernel_initializer=keras.initializers.RandomUniform(-limit, limit),
            bias_initializer=keras.initializers.Constant(bias),
            name=prefix + "delta",
        )(dt)
        b = layers.Dense(state_size, use_bias=False, name=prefix + "write")(u)
        c = layers.Dense(state_size, use_bias=False, name=prefix + "read")(u)
        y = SelectiveScan(name=prefix + "scan")([u, delta, b, c])
        y = layers.Multiply(name=prefix + "gated")([y, gate])
        y = layers.Dense(width, use_bias=False, name=prefix + "output")(y)
        x = layers.Add(name=prefix + "residual")([x, y])
    x = layers.RMSNormalization(name="final_norm")(x)
    x = layers.GlobalAveragePooling1D(name="mean_pool")(x)
    features = layers.Identity(name="features")(x)
    probabilities = layers.Dense(5, activation="softmax", name="logits")(features)
    return keras.Model(inputs, probabilities, name="mamba_v1")
