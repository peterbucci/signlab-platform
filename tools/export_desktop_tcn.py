"""Export the original desktop TCN from run-000439 for the shared desktop feature plan.

Use the verified sign_model_best.keras file from the original training run.
    python tools/export_desktop_tcn.py <checkpoint.keras>
"""

from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

from desktop_export import INPUT_SHAPE, LABELS, Array, Weights, export, read_groups

# SignLab docs/legacy/legacy-state.json records the original archive identity.
SOURCE_SHA256 = "d5e3d15cead7436342c15229e94a6becdfd41b1254f3caa5332cf64ad9cf3f0c"
SOURCE_BYTES = 2_458_533
# The saved graph uses four causal layers, even though the sweep config lists three rates.
DILATIONS = (1, 2, 4, 8)
EPSILON = 0.001


def read_weights(source: Path) -> Weights:
    groups: dict[str, tuple[str, ...]] = {}
    for i in range(len(DILATIONS)):
        suffix = f"_{i}" if i else ""
        groups[f"conv1d{suffix}"] = (f"kernel{i}", f"bias{i}")
        groups[f"layer_normalization{suffix}"] = (f"gamma{i}", f"beta{i}")
    groups["dense"] = ("out_w", "out_b")
    return read_groups(source, SOURCE_BYTES, SOURCE_SHA256, groups)


def build_model(weights: Weights) -> bytes:
    nodes: list[onnx.NodeProto] = []
    # Keras kernels use [time, in, out]. ONNX Conv uses [out, in, time].
    constants = [
        numpy_helper.from_array(
            value.transpose(2, 1, 0) if name.startswith("kernel") else value, name
        )
        for name, value in weights.items()
    ]
    constants.append(numpy_helper.from_array(np.array([1], np.int64), "time_axis"))

    def op(kind: str, inputs: list[str], output: str, **attrs: float | list[int]) -> str:
        nodes.append(helper.make_node(kind, inputs, [output], **attrs))
        return output

    x = "input"
    for i, dilation in enumerate(DILATIONS):
        channels_first = op("Transpose", [x], f"channels_first{i}", perm=[0, 2, 1])
        # A width-three causal filter looks back by two dilated steps, never ahead.
        conv = op(
            "Conv",
            [channels_first, f"kernel{i}", f"bias{i}"],
            f"conv{i}",
            dilations=[dilation],
            pads=[2 * dilation, 0],
        )
        relu = op("Relu", [conv], f"relu{i}")
        channels_last = op("Transpose", [relu], f"channels_last{i}", perm=[0, 2, 1])
        block = op(
            "LayerNormalization",
            [channels_last, f"gamma{i}", f"beta{i}"],
            f"block{i}",
            axis=-1,
            epsilon=EPSILON,
        )
        # Only the first block changes width (126 to 128), so it has no residual.
        x = op("Add", [x, block], f"residual{i}") if i else block
    pooled = op("ReduceMean", [x, "time_axis"], "pooled", keepdims=0)
    logits = op("Gemm", [pooled, "out_w", "out_b"], "logits")
    op("Softmax", [logits], "probabilities", axis=1)
    graph = helper.make_graph(
        nodes,
        "signlab_desktop_tcn_439",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, INPUT_SHAPE)],
        [helper.make_tensor_value_info("probabilities", TensorProto.FLOAT, [1, len(LABELS)])],
        initializer=constants,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
    onnx.checker.check_model(model, full_check=True)
    return model.SerializeToString(deterministic=True)


def reference(inputs: Array, weights: Weights) -> Array:
    """Compute each temporal tap in Keras layout, independently of the exported graph."""
    x = inputs.astype(np.float64)
    for i, dilation in enumerate(DILATIONS):
        padded = np.pad(x, ((0, 0), (2 * dilation, 0), (0, 0)))
        conv = sum(
            padded[:, t : t + x.shape[1], :] @ kernel
            for t, kernel in zip((0, dilation, 2 * dilation), weights[f"kernel{i}"], strict=True)
        )
        y = np.maximum(0, conv + weights[f"bias{i}"])
        centered = y - y.mean(axis=-1, keepdims=True)
        normalized = centered / np.sqrt(y.var(axis=-1, keepdims=True) + EPSILON)
        block = normalized * weights[f"gamma{i}"] + weights[f"beta{i}"]
        x = x + block if i else block
    logits = x.mean(axis=1) @ weights["out_w"] + weights["out_b"]
    scores = np.exp(logits - logits.max(axis=1, keepdims=True))
    return (scores / scores.sum(axis=1, keepdims=True)).astype(np.float32)


if __name__ == "__main__":
    export("desktop-tcn", read_weights, build_model, reference, seed=439)
