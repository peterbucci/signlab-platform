"""Rebuild the private desktop Dense + attention model for local comparisons.

Run from the repo root with the original run-000459 sign_model_best.keras file.
    python tools/export_desktop_dense.py <checkpoint.keras>

Tested with Python 3.12, h5py 3.14.0, NumPy 2.5.2, ONNX 1.22.0 and
ONNX Runtime 1.29.0. No camera data, Keras deserialization or training required.
"""

import argparse
import hashlib
import io
import math
import zipfile
from pathlib import Path

import h5py
import numpy as np
import onnx
import onnxruntime as ort
from numpy.typing import NDArray
from onnx import TensorProto, helper, numpy_helper

# Pinned to SignLab docs/legacy/legacy-state.json. The desktop registry called
# this model "mamba", but its actual graph has two dense blocks and attention.
SOURCE_SHA256 = "89647b516068950818bffabb9c269f31bef924bdcce0230ea509af9fea17559e"
SOURCE_BYTES = 467_230
OUTPUT = Path(__file__).resolve().parents[1] / "artifacts/comparison/desktop-dense.onnx"
LABELS = ("hello", "no", "please", "thank you", "yes")
INPUT_SHAPE = (1, 30, 126)
EPSILON = 1e-5
Array = NDArray[np.float32]
Weights = dict[str, Array]


def read_weights(source: Path) -> Weights:
    """Authenticate the entire archive before parsing any ZIP or HDF5 data."""
    with source.open("rb") as file:
        data = file.read(SOURCE_BYTES + 1)
    if len(data) != SOURCE_BYTES or hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError("Expected the original run-000459 desktop checkpoint")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        raw = archive.read("model.weights.h5")
    # Only inference parameters. Omit optimizer state and never run custom layers.
    groups = {
        "dense": ("w0", "b0"),
        "layer_normalization": ("gamma0", "beta0"),
        "dense_1": ("w1", "b1"),
        "layer_normalization_1": ("gamma1", "beta1"),
        "dense_2": ("attention_w", "attention_b"),
        "dense_3": ("out_w", "out_b"),
    }
    with h5py.File(io.BytesIO(raw), "r") as file:
        return {
            name: file[f"layers/{group}/vars/{index}"][()]
            for group, names in groups.items()
            for index, name in enumerate(names)
        }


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
    projection = op("MatMul", [x, "attention_w"], "projection")
    scores = op("Add", [projection, "attention_b"], "scores")
    energy = op("Tanh", [scores], "energy")
    attention = op("Softmax", [energy], "attention", axis=1)
    # Weighted sum over the 30 frames, followed by the five-way softmax.
    transpose = op("Transpose", [attention], "transposed", perm=[0, 2, 1])
    pooled = op("MatMul", [transpose, x], "pooled")
    features = op("Flatten", [pooled], "features", axis=1)
    logits = op("MatMul", [features, "out_w"], "unbiased")
    affine = op("Add", [logits, "out_b"], "logits")
    op("Softmax", [affine], "probabilities", axis=1)
    graph = helper.make_graph(
        nodes,
        "signlab_desktop_dense_459",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, INPUT_SHAPE)],
        [helper.make_tensor_value_info("probabilities", TensorProto.FLOAT, [1, len(LABELS)])],
        initializer=constants,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
    onnx.checker.check_model(model, full_check=True)
    return model.SerializeToString(deterministic=True)


def reference(inputs: Array, weights: Weights) -> Array:
    """Independent NumPy forward pass with explicit normalization and temporal reduction."""
    x = inputs.astype(np.float64)
    for i in range(2):
        x = x @ weights[f"w{i}"] + weights[f"b{i}"]
        x = 0.5 * x * (1 + np.vectorize(math.erf)(x / math.sqrt(2)))
        centered = x - x.mean(axis=-1, keepdims=True)
        x = centered / np.sqrt(x.var(axis=-1, keepdims=True) + EPSILON)
        x = x * weights[f"gamma{i}"] + weights[f"beta{i}"]
    scores = np.tanh(x @ weights["attention_w"] + weights["attention_b"])
    attention = np.exp(scores)
    attention /= attention.sum(axis=1, keepdims=True)
    pooled = (x * attention).sum(axis=1)
    logits = pooled @ weights["out_w"] + weights["out_b"]
    scores = np.exp(logits - logits.max(axis=1, keepdims=True))
    return (scores / scores.sum(axis=1, keepdims=True)).astype(np.float32)


def verify(model: bytes, weights: Weights) -> tuple[int, float]:
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(459)
    cases = [np.zeros(INPUT_SHAPE, np.float32), np.ones(INPUT_SHAPE, np.float32)]
    cases.extend(rng.standard_normal(INPUT_SHAPE, dtype=np.float32) for _ in range(30))
    maximum = 0.0
    for inputs in cases:
        expected = reference(inputs, weights)
        actual = session.run(["probabilities"], {"input": inputs})[0]
        if not np.isfinite(actual).all() or actual.argmax() != expected.argmax():
            raise ValueError("Non-finite scores or decision mismatch")
        np.testing.assert_allclose(actual, expected, rtol=0, atol=1e-5, equal_nan=False)
        maximum = max(maximum, float(np.max(np.abs(actual - expected))))
    return len(cases), maximum


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    args = parser.parse_args()
    weights = read_weights(args.checkpoint)
    model = build_model(weights)
    count, error = verify(model, weights)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    if OUTPUT.exists():
        if OUTPUT.read_bytes() != model:
            raise ValueError("A different export already exists. Check its provenance first.")
    else:
        with OUTPUT.open("xb") as file:
            file.write(model)
    print(f"Verified {count} synthetic cases, maximum absolute error {error:.3g}")
    print(f"{OUTPUT.name} {len(model)} bytes sha256:{hashlib.sha256(model).hexdigest()}")


if __name__ == "__main__":
    main()
