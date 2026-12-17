"""Mamba-1 CPU verification with an independent scalar recurrence and synthetic clips."""

from math import exp

import numpy as np
import pytest
from numpy.typing import NDArray


def _reference(
    u: NDArray[np.float32],
    delta: NDArray[np.float32],
    b: NDArray[np.float32],
    c: NDArray[np.float32],
    log_a: NDArray[np.float32],
    skip: NDArray[np.float32],
) -> NDArray[np.float64]:
    """Real, ungrouped selective_scan_ref with positive delta, before the SiLU gate.

    Compare https://github.com/state-spaces/mamba/blob/main/mamba_ssm/ops/selective_scan_interface.py.
    Each scalar state retains exp(dt * A) of its old value and adds dt * B * u.
    """
    result = np.empty(u.shape, dtype=np.float64)
    for clip in range(len(u)):
        h = np.zeros(log_a.shape, dtype=np.float64)
        for t in range(u.shape[1]):
            for channel in range(u.shape[2]):
                step = float(delta[clip, t, channel])
                value = float(u[clip, t, channel])
                y = value * skip[channel].item()
                for j in range(h.shape[1]):
                    a = -exp(log_a[channel, j].item())
                    h[channel, j] = (
                        exp(step * a) * h[channel, j] + step * value * b[clip, t, j].item()
                    )
                    y += h[channel, j] * c[clip, t, j].item()
                result[clip, t, channel] = y
    return result


def test_selective_scan_matches_scalar_reference_and_resets() -> None:
    from signlab_worker.training.selective import SelectiveScan

    u = np.array([[[1, -2], [0, 2], [1.5, 0], [-1, 1]]], dtype=np.float32)
    delta = np.array([[[0.2, 0.1], [0.5, 0.4], [0.1, 0.3], [0.3, 0.8]]], dtype=np.float32)
    b = np.array([[[1, 0, 0], [1, 2, 0], [0, 2, -1], [0, 0, 1]]], dtype=np.float32)
    c = np.array([[[0, 1, 1], [1, 0, 2], [1, -1, 0], [2, 0, 1]]], dtype=np.float32)
    log_a = np.log(np.array([[1, 2, 3], [0.25, 4, 2]], dtype=np.float32))
    skip = np.array([1.75, -0.5], dtype=np.float32)
    layer = SelectiveScan()
    layer([u, delta, b, c])
    layer.set_weights([log_a, skip])
    expected = _reference(u, delta, b, c, log_a, skip)
    actual = layer([u, delta, b, c]).numpy()
    np.testing.assert_allclose(actual, expected, atol=1e-6, rtol=1e-6)
    # A zero input can read an earlier write. It cannot read the preceding clip.
    assert actual[0, 1, 0] > 0
    np.testing.assert_array_equal(layer([np.zeros_like(u), delta, b, c]), 0)


@pytest.mark.parametrize(("states", "expansion", "depth"), [(1, 1, 1), (4, 3, 2)])
def test_mixer_is_selective_causal_and_independent_across_clips(
    states: int, expansion: int, depth: int
) -> None:
    import keras

    from signlab_worker.training.selective import build_mamba

    keras.utils.set_random_seed(18)
    model = build_mamba(
        width=8, state_size=states, expansion=expansion, kernel_size=3, dt_rank=2, depth=depth
    )
    channels = 8 * expansion
    for i in range(depth):
        prefix = f"mamba_{i}_"
        assert model.get_layer(prefix + "scan").log_a.shape == (channels, states)
        assert model.get_layer(prefix + "scan").skip.shape == (channels,)
        assert model.get_layer(prefix + "dt_low_rank").units == 2
        assert model.get_layer(prefix + "conv").kernel_size == (3,)
    readouts = ["mamba_0_" + name for name in ("delta", "write", "read")]
    probe = keras.Model(model.input, [model.get_layer(k).output for k in [*readouts, "final_norm"]])
    batch = np.random.default_rng(15).standard_normal((2, 30, 126), dtype=np.float32)
    batch[1, :12] = batch[0, :12]
    delta, b, c, outputs = probe(batch)
    assert np.all(delta.numpy() > 0)
    for activation in (delta, b, c, outputs):
        data = activation.numpy()
        np.testing.assert_allclose(data[0, :12], data[1, :12], atol=1e-6, rtol=1e-6)
        assert not np.allclose(data[0, 12:], data[1, 12:])

    separately = probe(batch[1:])[-1]
    np.testing.assert_allclose(separately, outputs[1:], atol=2e-6, rtol=2e-6)
    model(batch[:1])
    np.testing.assert_array_equal(probe(batch[1:])[-1], separately)


def test_prediction_backpropagates_through_every_selective_parameter() -> None:
    import keras
    import tensorflow as tf

    from signlab_worker.training.selective import build_mamba

    keras.utils.set_random_seed(21)
    model = build_mamba(width=8, state_size=3, expansion=2, kernel_size=4, dt_rank=2, depth=1)
    batch = np.random.default_rng(15).standard_normal((2, 30, 126), dtype=np.float32)
    with tf.GradientTape() as tape:
        target = model(batch, training=True)[0, 0]
    weights = model.trainable_weights
    for weight, gradient in zip(weights, tape.gradient(target, weights), strict=True):
        assert gradient is not None, weight.path
        assert np.isfinite(gradient).all() and np.any(gradient), weight.path
