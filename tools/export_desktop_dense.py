"""Rebuild the private desktop Dense + attention model for local comparisons.

Run from the repo root with the original run-000459 sign_model_best.keras file.
    python tools/export_desktop_dense.py <checkpoint.keras>

Tested with Python 3.12, h5py 3.14.0, NumPy 2.5.2, ONNX 1.22.0 and
ONNX Runtime 1.29.0. No camera data, Keras deserialization or training required.
"""

import math
from pathlib import Path

import numpy as np
import onnx
from onnx import helper, numpy_helper

from desktop_export import (
    Array,
    Weights,
    attention_reference,
    export,
    finish_model,
    read_groups,
)

# Pinned to SignLab docs/legacy/legacy-state.json. The desktop registry called
# this model "mamba", but its actual graph has two dense blocks and attention.
SOURCE_SHA256 = "89647b516068950818bffabb9c269f31bef924bdcce0230ea509af9fea17559e"
SOURCE_BYTES = 467_230
EPSILON = 1e-5


def read_weights(source: Path) -> Weights:
    groups = {
        "dense": ("w0", "b0"),
        "layer_normalization": ("gamma0", "beta0"),
        "dense_1": ("w1", "b1"),
        "layer_normalization_1": ("gamma1", "beta1"),
        "dense_2": ("attention_w", "attention_b"),
        "dense_3": ("out_w", "out_b"),
    }
    return read_groups(source, SOURCE_BYTES, SOURCE_SHA256, groups)


def build_model(weights: Weights) -> bytes:
    nodes: list[onnx.NodeProto] = []
    constants = [numpy_helper.from_array(value, name) for name, value in weights.items()] + [
        numpy_helper.from_array(np.array(v, np.float32), name)
        for name, v in (("sqrt2", math.sqrt(2)), ("one", 1), ("half", 0.5))
    ]

    def op(kind: str, inputs: list[str], output: str, **attrs: float | list[int]) -> str:
        nodes.append(helper.make_node(kind, inputs, [output], **attrs))
        return output

    x = "input"
    for i in range(2):
        product = op("MatMul", [x, f"w{i}"], f"product{i}")
        z = op("Add", [product, f"b{i}"], f"z{i}")
        # Exact GELU, expressed with operators available in the browser's WASM backend.
        scaled = op("Div", [z, "sqrt2"], f"scaled{i}")
        erf = op("Erf", [scaled], f"erf{i}")
        factor = op("Add", [erf, "one"], f"factor{i}")
        half = op("Mul", [z, "half"], f"half{i}")
        gelu = op("Mul", [half, factor], f"gelu{i}")
        x = op(
            "LayerNormalization",
            [gelu, f"gamma{i}", f"beta{i}"],
            f"block{i}",
            axis=-1,
            epsilon=EPSILON,
        )
    return finish_model(nodes, constants, weights, x, "signlab_desktop_dense_459")


def reference(inputs: Array, weights: Weights) -> Array:
    """Independent NumPy forward pass with explicit normalization and temporal reduction."""
    x = inputs.astype(np.float64)
    for i in range(2):
        x = x @ weights[f"w{i}"] + weights[f"b{i}"]
        x = 0.5 * x * (1 + np.vectorize(math.erf)(x / math.sqrt(2)))
        centered = x - x.mean(axis=-1, keepdims=True)
        x = centered / np.sqrt(x.var(axis=-1, keepdims=True) + EPSILON)
        x = x * weights[f"gamma{i}"] + weights[f"beta{i}"]
    return attention_reference(x, weights)


if __name__ == "__main__":
    export("desktop-dense", read_weights, build_model, reference, seed=459)
