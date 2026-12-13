import { Buffer } from "node:buffer";

// Test-only encoding of the public SignLab parity probe (ONNX IR 13, opset 18).
// The golden digest covers every byte. No trained parameters or downloaded files are needed.
function varint(value: number): Buffer {
  const bytes: number[] = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  return Buffer.from([...bytes, value]);
}

function integer(id: number, value: number): Buffer {
  return Buffer.concat([varint(id * 8), varint(value)]);
}

function field(id: number, ...parts: (string | Buffer)[]): Buffer {
  const bytes = Buffer.concat(
    parts.map((part) => (typeof part === "string" ? Buffer.from(part) : part)),
  );
  return Buffer.concat([varint(id * 8 + 2), varint(bytes.length), bytes]);
}

function floats(values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeFloatLE(value, 4 * i));
  return bytes;
}

function tensor(name: string, dimensions: number[]): Buffer {
  const shape = field(2, ...dimensions.map((size) => field(1, integer(1, size))));
  return Buffer.concat([field(1, name), field(2, field(1, integer(1, 1), shape))]);
}

function attribute(name: string, value: number): Buffer {
  return field(5, field(1, name), integer(3, value), integer(20, 2));
}

export function createRuntimeProbe(): Uint8Array {
  const weights = floats(
    Array.from({ length: 126 * 6 }, (_, i) => {
      const row = Math.floor(i / 6);
      const column = i % 6;
      return ((((row + 1) * (column + 3)) % 17) - 8) / 500;
    }),
  );
  const bias = floats([0.03, -0.02, 0.01, -0.01, 0.02, -0.03]);
  const graph = field(
    7,
    field(
      1,
      field(1, "input"),
      field(1, "mean_axes"),
      field(2, "pooled"),
      field(4, "ReduceMean"),
      attribute("keepdims", 0),
    ),
    field(
      1,
      field(1, "pooled"),
      field(1, "weights"),
      field(1, "bias"),
      field(2, "logits"),
      field(4, "Gemm"),
    ),
    field(
      1,
      field(1, "logits"),
      field(2, "probabilities"),
      field(4, "Softmax"),
      attribute("axis", 1),
    ),
    field(2, "signlab_candidate_runtime_test_probe"),
    field(5, integer(1, 1), integer(2, 7), field(7, varint(1)), field(8, "mean_axes")),
    field(5, integer(1, 126), integer(1, 6), integer(2, 1), field(4, weights), field(8, "weights")),
    field(5, integer(1, 6), integer(2, 1), field(4, bias), field(8, "bias")),
    field(11, tensor("input", [1, 64, 126])),
    field(12, tensor("probabilities", [1, 6])),
  );
  return Buffer.concat([
    integer(1, 13),
    field(2, "signlab-test-fixture"),
    field(6, "MIT test-only deterministic probe; not a trained candidate model."),
    graph,
    field(8, field(1, ""), integer(2, 18)),
  ]);
}
