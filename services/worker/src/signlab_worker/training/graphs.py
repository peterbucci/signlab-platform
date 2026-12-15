"""Fixed five-class graphs verified against the three desktop checkpoint configurations."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import keras

PRESETS: tuple[str, ...] = ("dense-459", "tcn-439", "lstm-417")


def build_model(preset: str) -> keras.Model:
    """Build an uncompiled graph. The runner sets CPU limits and seeds before construction."""
    if preset not in PRESETS:
        raise ValueError("Unsupported desktop model preset")

    import keras
    from keras import layers

    inputs = keras.Input(shape=(30, 126), dtype="float32", name="input")
    x = inputs
    if preset == "tcn-439":
        # The original recipe listed three dilations but generated the fourth as 2**3.
        for i, dilation in enumerate((1, 2, 4, 8)):
            block = layers.Conv1D(
                128,
                3,
                padding="causal",
                dilation_rate=dilation,
                activation="relu",
                name=f"tcn_conv_{i}",
            )(x)
            block = layers.LayerNormalization(epsilon=1e-3, name=f"tcn_ln_{i}")(block)
            block = layers.Dropout(0.0, name=f"tcn_drop_{i}")(block)
            # The first block changes width from 126 to 128 and has no skip connection.
            x = block if i == 0 else layers.Add(name=f"tcn_res_{i}")([x, block])
        x = layers.GlobalAveragePooling1D(name="tcn_gap")(x)
    else:
        for i in range(2):
            if preset == "dense-459":
                x = layers.Dense(128, activation="gelu", name=f"dense_{i}")(x)
                # The legacy "rms" option selected ordinary LayerNorm with a smaller epsilon.
                x = layers.LayerNormalization(epsilon=1e-5, name=f"dense_ln_{i}")(x)
                x = layers.Dropout(0.0, name=f"dense_drop_{i}")(x)
            else:
                x = layers.LSTM(128, return_sequences=True, dropout=0.2, name=f"causal_lstm_{i}")(x)
                x = layers.Dropout(0.2, name=f"causal_lstm_dropout_{i}")(x)

        scores = layers.Dense(1, activation="tanh", name="attn_scores")(x)
        weights = layers.Softmax(axis=1, name="attn_softmax")(scores)
        weighted = layers.Multiply(name="attn_weighted")([x, weights])
        # A native operation keeps the original sum over time safe to reload without plugins.
        x = keras.ops.sum(weighted, axis=1)

    features = layers.Identity(name="features")(x)
    probabilities = layers.Dense(5, activation="softmax", name="logits")(features)
    return keras.Model(inputs, probabilities, name=preset.replace("-", "_"))
