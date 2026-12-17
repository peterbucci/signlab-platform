"""Check the temporal operations used by the compact encoder and GRU presets."""

import numpy as np
import pytest

from signlab_worker.training.encoders import build_encoder, build_gru


@pytest.mark.parametrize("convolution", [True, False])
def test_encoder_projects_rows_and_adds_positions_before_full_attention(
    convolution: bool,
) -> None:
    import keras

    keras.utils.set_random_seed(33)
    model = build_encoder(
        convolution=convolution, width=15, heads=3, ff_width=22, depth=2, dropout=0.25
    )
    if convolution:
        assert model.name == "cnn_transformer_v1"
        stem = model.get_layer("local_conv")
        assert isinstance(stem, keras.layers.Conv1D)
        assert stem.kernel_size == (3,) and stem.padding == "same" and stem.filters == 15
        assert stem.get_config()["activation"] == "gelu"
    else:
        assert model.name == "transformer_v1"
        stem = model.get_layer("row_projection")
        assert isinstance(stem, keras.layers.Dense) and stem.units == 15
        assert stem.get_config()["activation"] == "linear"

    for i in range(2):
        attention = model.get_layer(f"attention_{i}")
        assert isinstance(attention, keras.layers.MultiHeadAttention)
        assert attention.num_heads == 3 and attention.key_dim == 5
        assert model.get_layer(f"ff_expand_{i}").units == 22
        assert model.get_layer(f"ff_project_{i}").units == 15
        for part in ("attn", "ff"):
            assert model.get_layer(f"{part}_dropout_{i}").rate == 0.25
            assert isinstance(model.get_layer(f"{part}_residual_{i}"), keras.layers.Add)

    # Two sequences agree up to the last row. The first attention query can see that row.
    probe = keras.Model(
        model.input,
        [
            model.get_layer("attn_norm_0").input,
            model.get_layer("attention_0").output,
            model.get_layer("output_norm").output,
            model.get_layer("features").output,
        ],
    )
    clips = np.zeros((2, 30, 126), dtype=np.float32)
    clips[1, -1] = np.linspace(-1, 1, 126)
    rows, attended, final, pooled = (part.numpy() for part in probe(clips, training=False))
    np.testing.assert_allclose(rows[0, :, 0], np.sin(np.arange(30)), atol=1e-6)
    np.testing.assert_allclose(rows[0, :, 1], np.cos(np.arange(30)), atol=1e-6)
    np.testing.assert_array_equal(rows[0, 0], rows[1, 0])
    assert not np.allclose(attended[0, 0], attended[1, 0])
    np.testing.assert_allclose(pooled, final.mean(axis=1), atol=1e-6)


def test_gru_forward_prefix_and_last_state_readout() -> None:
    import keras

    keras.utils.set_random_seed(34)
    model = build_gru(width=11, depth=2, dropout=0.15)
    assert model.name == "gru_v1"
    first, last = model.get_layer("gru_0"), model.get_layer("gru_1")
    for layer in (first, last):
        assert isinstance(layer, keras.layers.GRU)
        assert layer.units == 11 and layer.dropout == 0.15
        assert not layer.go_backwards and not layer.stateful
    assert first.return_sequences and not last.return_sequences
    assert model.get_layer("features").input is last.output
    probe = keras.Model(model.input, [first.output, last.output])
    clips = np.ones((2, 30, 126), dtype=np.float32)
    clips[1, -1] *= -1
    steps, state = (part.numpy() for part in probe(clips, training=False))
    np.testing.assert_allclose(steps[0, :-1], steps[1, :-1], atol=1e-6)
    assert not np.allclose(state[0], state[1])


def test_invalid_settings_cannot_drop_a_block_or_truncate_a_head() -> None:
    with pytest.raises(ValueError, match="divisible"):
        build_encoder(convolution=False, width=17, heads=4, ff_width=16, depth=1, dropout=0.0)
    with pytest.raises(ValueError, match="dropout"):
        build_encoder(convolution=True, width=16, heads=4, ff_width=16, depth=1, dropout=1.0)
    with pytest.raises(ValueError, match="GRU"):
        build_gru(width=8, depth=0, dropout=0.1)
