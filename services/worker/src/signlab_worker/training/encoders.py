"""Native Keras graphs operating on complete, dense desktop clips."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import keras
    import numpy as np
    from numpy.typing import NDArray


def _positions(width: int) -> NDArray[np.float32]:
    """Fixed sine/cosine pairs indexed by resampled row, independent of the example."""
    import numpy as np

    phase = np.arange(30)[:, None] * 10000.0 ** (-np.arange(0, width, 2) / width)
    table = np.empty((30, width), dtype=np.float32)
    table[:, 0::2] = np.sin(phase)
    table[:, 1::2] = np.cos(phase[:, : width // 2])
    return table


def _classifier(inputs: keras.KerasTensor, pooled: keras.KerasTensor, name: str) -> keras.Model:
    import keras

    features = keras.layers.Identity(name="features")(pooled)
    probabilities = keras.layers.Dense(5, activation="softmax", name="logits")(features)
    return keras.Model(inputs, probabilities, name=name)


def build_encoder(
    *, convolution: bool, width: int, heads: int, ff_width: int, depth: int, dropout: float
) -> keras.Model:
    """Project each row or its three-row neighborhood, then attend across the full clip."""
    if width < 2 or heads < 1 or width % heads or ff_width < 1 or depth < 1:
        raise ValueError("Expected positive encoder sizes and a width divisible by heads")
    if type(convolution) is not bool or not 0 <= dropout < 1:
        raise ValueError("Invalid projection or dropout")

    import keras
    from keras import layers

    inputs = keras.Input(shape=(30, 126), dtype="float32", name="input")
    if convolution:
        x = layers.Conv1D(width, 3, padding="same", activation="gelu", name="local_conv")(inputs)
    else:
        x = layers.Dense(width, name="row_projection")(inputs)

    # Without position information, mean pooling over self-attention would erase row order.
    x = keras.ops.add(x, _positions(width))
    for i in range(depth):
        norm = layers.LayerNormalization(epsilon=1e-5, name=f"attn_norm_{i}")(x)
        attended = layers.MultiHeadAttention(
            num_heads=heads, key_dim=width // heads, name=f"attention_{i}"
        )(norm, norm)
        attended = layers.Dropout(dropout, name=f"attn_dropout_{i}")(attended)
        x = layers.Add(name=f"attn_residual_{i}")([x, attended])
        hidden = layers.LayerNormalization(epsilon=1e-5, name=f"ff_norm_{i}")(x)
        hidden = layers.Dense(ff_width, activation="gelu", name=f"ff_expand_{i}")(hidden)
        hidden = layers.Dense(width, name=f"ff_project_{i}")(hidden)
        hidden = layers.Dropout(dropout, name=f"ff_dropout_{i}")(hidden)
        x = layers.Add(name=f"ff_residual_{i}")([x, hidden])

    x = layers.LayerNormalization(epsilon=1e-5, name="output_norm")(x)
    pooled = layers.GlobalAveragePooling1D(name="temporal_mean")(x)
    return _classifier(inputs, pooled, "cnn_transformer_v1" if convolution else "transformer_v1")


def build_gru(*, width: int, depth: int, dropout: float) -> keras.Model:
    """Read the final hidden state of a forward GRU stack, resetting on every clip."""
    if width < 1 or depth < 1 or not 0 <= dropout < 1:
        raise ValueError("Invalid GRU size or dropout")

    import keras
    from keras import layers

    inputs = keras.Input(shape=(30, 126), dtype="float32", name="input")
    x = inputs
    for i in range(depth):
        x = layers.GRU(width, return_sequences=i < depth - 1, dropout=dropout, name=f"gru_{i}")(x)
    return _classifier(inputs, x, "gru_v1")
