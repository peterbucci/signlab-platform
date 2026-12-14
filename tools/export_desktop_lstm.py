"""Export the original run-000417 LSTM with attention to local ONNX.

    python tools/export_desktop_lstm.py <checkpoint.keras>

Read only the pinned inference weights. Dropout is inactive at prediction time.
"""

from pathlib import Path

import numpy as np
from numpy.typing import NDArray
from onnx import helper, numpy_helper

from desktop_export import (
    Array,
    Weights,
    attention_reference,
    export,
    finish_model,
    read_groups,
)

SOURCE_SHA256 = "b175174c2daa4ccd33bb9fb49120d7399a61aab95c3bdfa378ba40aa57ace7ee"
SOURCE_BYTES = 3_210_098


def read_weights(source: Path) -> Weights:
    groups = {
        "lstm/cell": ("w0", "r0", "b0"),
        "lstm_1/cell": ("w1", "r1", "b1"),
        "dense": ("attention_w", "attention_b"),
        "dense_1": ("out_w", "out_b"),
    }
    return read_groups(source, SOURCE_BYTES, SOURCE_SHA256, groups)


# Keras stores two forward LSTMs in input, forget, cell, output order.
# ONNX takes input, output, forget, cell with a leading direction axis.
def to_onnx_gates(x: Array) -> Array:
    i, f, c, o = np.split(x, 4, axis=-1)
    return np.concatenate((i, o, f, c), axis=-1).T[None, ...]


def build_model(weights: Weights) -> bytes:
    nodes = [helper.make_node("Transpose", ["input"], ["sequence"], perm=[1, 0, 2])]
    constants = [numpy_helper.from_array(np.array([1], np.int64), "direction_axis")]
    x = "sequence"
    for index in range(2):
        w, r, b = (f"{key}{index}" for key in "wrb")
        bias = to_onnx_gates(weights[b])
        # Keras stores one learned bias. ONNX adds input and recurrent biases.
        constants.extend(
            [
                numpy_helper.from_array(to_onnx_gates(weights[w]), w),
                numpy_helper.from_array(to_onnx_gates(weights[r]), r),
                numpy_helper.from_array(np.concatenate((bias, np.zeros_like(bias)), axis=1), b),
            ]
        )
        full, states = f"lstm{index}", f"states{index}"
        nodes.append(helper.make_node("LSTM", [x, w, r, b], [full], hidden_size=128))
        nodes.append(helper.make_node("Squeeze", [full, "direction_axis"], [states]))
        x = states
    nodes.append(helper.make_node("Transpose", [x], ["encoded"], perm=[1, 0, 2]))
    return finish_model(nodes, constants, weights, "encoded", "signlab_desktop_lstm_417")


def sigmoid(values: NDArray[np.float64]) -> NDArray[np.float64]:
    return 1 / (1 + np.exp(-values))


def reference(inputs: Array, weights: Weights) -> Array:
    """Independent NumPy recurrence in original Keras order, zero initial state."""
    x = inputs.astype(np.float64)
    for index in range(2):
        projected = x @ weights[f"w{index}"] + weights[f"b{index}"]
        hidden = np.zeros((x.shape[0], 128), dtype=np.float64)
        cell = np.zeros_like(hidden)
        steps = []
        for t in range(x.shape[1]):
            gates = projected[:, t] + hidden @ weights[f"r{index}"]
            i, f, c, o = np.split(gates, 4, axis=-1)
            cell = sigmoid(f) * cell + sigmoid(i) * np.tanh(c)
            hidden = sigmoid(o) * np.tanh(cell)
            steps.append(hidden)
        x = np.stack(steps, axis=1)
    return attention_reference(x, weights)


if __name__ == "__main__":
    export("desktop-lstm", read_weights, build_model, reference, seed=417)
