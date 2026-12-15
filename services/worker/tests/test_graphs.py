"""Graph checks use archived parameter counts and synthetic inputs only."""

from pathlib import Path

import numpy as np
import pytest

from signlab_worker.training.graphs import build_model


@pytest.mark.parametrize(
    ("preset", "parameters"), [("dense-459", 34_054), ("tcn-439", 198_021), ("lstm-417", 262_918)]
)
def test_desktop_graph_and_safe_reload(preset: str, parameters: int, tmp_path: Path) -> None:
    import keras

    model = build_model(preset)
    assert model.input_shape == (None, 30, 126)
    assert model.output_shape == (None, 5)
    assert model.count_params() == parameters
    assert model.get_layer("features").output.shape == (None, 128)

    batch = np.random.default_rng(21).standard_normal((2, 30, 126), dtype=np.float32)
    expected = model(batch, training=False).numpy()
    np.testing.assert_allclose(expected.sum(axis=1), 1, rtol=1e-6)
    path = tmp_path / "synthetic.keras"
    model.save(path)
    restored = keras.saving.load_model(path, safe_mode=True, compile=False)
    np.testing.assert_allclose(restored(batch, training=False), expected, atol=1e-6, rtol=0)


@pytest.mark.parametrize("preset", ["dense-459", "lstm-417"])
def test_attention_pools_frames(preset: str) -> None:
    import keras

    model = build_model(preset)
    for i in range(2):
        if preset == "dense-459":
            assert model.get_layer(f"dense_{i}").get_config()["activation"] == "gelu"
            norm = model.get_layer(f"dense_ln_{i}")
            assert isinstance(norm, keras.layers.LayerNormalization)
            assert norm.epsilon == 1e-5 and norm.center and norm.scale
            assert model.get_layer(f"dense_drop_{i}").rate == 0.0
        else:
            lstm = model.get_layer(f"causal_lstm_{i}")
            assert lstm.return_sequences and not lstm.go_backwards and not lstm.stateful
            assert lstm.dropout == 0.2 and lstm.recurrent_dropout == 0
            assert model.get_layer(f"causal_lstm_dropout_{i}").rate == 0.2

    scores = model.get_layer("attn_scores")
    assert scores.get_config()["activation"] == "tanh"
    probe = keras.Model(
        model.input, [scores.input, scores.output, model.get_layer("features").output]
    )
    batch = np.random.default_rng(17).standard_normal((2, 30, 126), dtype=np.float32)
    frames, logits, pooled = probe(batch, training=False)
    expected = np.exp(logits.numpy())
    expected /= expected.sum(axis=1, keepdims=True)
    np.testing.assert_allclose(pooled, (frames.numpy() * expected).sum(axis=1), atol=1e-6, rtol=0)


def test_tcn_uses_four_causal_blocks_and_three_residuals() -> None:
    import keras

    model = build_model("tcn-439")
    for i, dilation in enumerate((1, 2, 4, 8)):
        conv = model.get_layer(f"tcn_conv_{i}")
        assert conv.padding == "causal" and conv.kernel_size == (3,)
        assert conv.dilation_rate == (dilation,) and conv.get_config()["activation"] == "relu"
        assert model.get_layer(f"tcn_ln_{i}").epsilon == 1e-3
        assert model.get_layer(f"tcn_drop_{i}").rate == 0
    assert sum(isinstance(layer, keras.layers.Add) for layer in model.layers) == 3
    assert isinstance(model.get_layer("tcn_gap"), keras.layers.GlobalAveragePooling1D)


def test_unknown_model_never_falls_back_to_dense() -> None:
    with pytest.raises(ValueError, match="preset"):
        build_model("unsupported")
