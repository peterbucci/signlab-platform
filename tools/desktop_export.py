"""Offline export utilities for verified private desktop Keras checkpoints."""

import argparse
import hashlib
import io
import json
import zipfile
from collections.abc import Callable
from pathlib import Path

import h5py
import numpy as np
import onnx
import onnxruntime as ort
from numpy.typing import NDArray
from onnx import TensorProto, helper, numpy_helper

ROOT = Path(__file__).resolve().parents[1]
LABELS = ("hello", "no", "please", "thank you", "yes")
INPUT_SHAPE = (1, 30, 126)
Array = NDArray[np.float32]
Weights = dict[str, Array]


def read_groups(
    source: Path,
    expected_bytes: int,
    expected_sha256: str,
    groups: dict[str, tuple[str, ...]],
) -> Weights:
    """Authenticate the archive before parsing any ZIP or HDF5 data."""
    with source.open("rb") as file:
        data = file.read(expected_bytes + 1)
    if len(data) != expected_bytes or hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ValueError("Expected the pinned original desktop checkpoint")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        raw = archive.read("model.weights.h5")
    # Only inference parameters. Omit optimizer state and never run custom layers.
    with h5py.File(io.BytesIO(raw), "r") as file:
        return {
            name: file[f"layers/{group}/vars/{index}"][()]
            for group, names in groups.items()
            for index, name in enumerate(names)
        }


def finish_model(
    nodes: list[onnx.NodeProto],
    constants: list[onnx.TensorProto],
    weights: Weights,
    x: str,
    name: str,
) -> bytes:
    """Append the shared temporal attention and five-class prediction layers."""
    initialized = {item.name for item in constants}
    for key in ("attention_w", "attention_b", "out_w", "out_b"):
        if key not in initialized:
            constants.append(numpy_helper.from_array(weights[key], key))

    def op(kind: str, inputs: list[str], output: str, **attrs: float | list[int]) -> str:
        nodes.append(helper.make_node(kind, inputs, [output], **attrs))
        return output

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
        name,
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, INPUT_SHAPE)],
        [helper.make_tensor_value_info("probabilities", TensorProto.FLOAT, [1, len(LABELS)])],
        initializer=constants,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
    onnx.checker.check_model(model, full_check=True)
    return model.SerializeToString(deterministic=True)


def attention_reference(x: Array, weights: Weights) -> Array:
    scores = np.tanh(x @ weights["attention_w"] + weights["attention_b"])
    attention = np.exp(scores)
    attention /= attention.sum(axis=1, keepdims=True)
    pooled = (x * attention).sum(axis=1)
    logits = pooled @ weights["out_w"] + weights["out_b"]
    scores = np.exp(logits - logits.max(axis=1, keepdims=True))
    return (scores / scores.sum(axis=1, keepdims=True)).astype(np.float32)


def verify(
    model: bytes, weights: Weights, reference: Callable[[Array, Weights], Array], seed: int
) -> tuple[int, float]:
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(seed)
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


def export(
    model_id: str,
    read_weights: Callable[[Path], Weights],
    build_model: Callable[[Weights], bytes],
    reference: Callable[[Array, Weights], Array],
    seed: int,
) -> None:
    """Check a deterministic ONNX export against the independent forward pass and catalog."""
    parser = argparse.ArgumentParser(description=f"Export original desktop run {seed}")
    parser.add_argument("checkpoint", type=Path)
    args = parser.parse_args()
    weights = read_weights(args.checkpoint)
    model = build_model(weights)
    count, error = verify(model, weights, reference, seed)
    digest = "sha256:" + hashlib.sha256(model).hexdigest()
    print(f"Verified {count} synthetic cases, maximum absolute error {error:.3g}")
    print(f"{model_id}.onnx {len(model)} bytes {digest}")
    catalog = ROOT / "apps/demo/resources/comparison-models-v1.json"
    expected = json.loads(catalog.read_text(encoding="utf-8")).get(model_id)
    if not expected or len(model) != expected["bytes"] or digest != expected["sha256"]:
        raise ValueError("Export differs from the reviewed model. Check source and tool versions.")
    output = ROOT / "artifacts/comparison" / f"{model_id}.onnx"
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        if output.read_bytes() != model:
            raise ValueError("A different export already exists. Check its provenance first.")
    else:
        with output.open("xb") as file:
            file.write(model)
