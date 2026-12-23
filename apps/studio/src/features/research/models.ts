import Ajv from "ajv";
import generated from "../../../../../packages/contracts/architectures/presets.json";
import schema from "../../../../../packages/contracts/architectures/schema.json";
import type { Architecture } from "../../../../../packages/contracts/architectures/types";
import { baseline, describe, digest } from "../plans/contract";

export type { Architecture };
export type Family = Architecture["id"];
export const families = {
  "dense-459-v1": [
    "Dense + Attention",
    "Two 128-unit GELU projections with layer normalization. Learned attention pools the frames without mixing time steps. No dropout.",
  ],
  "tcn-439-v1": [
    "TCN",
    "Four causal 128-channel convolutions with kernel 3 and dilations 1, 2, 4 and 8. ReLU, layer normalization and three residual connections. Temporal mean.",
  ],
  "lstm-417-v1": [
    "LSTM",
    "Two forward 128-unit recurrent layers return sequences. Internal and external dropout of 0.2 with learned attention pooling.",
  ],
  "gru-v1": ["GRU", "Forward gated recurrence. The last state summarizes the sequence."],
  "transformer-v1": [
    "Transformer",
    "Frame projection with sinusoidal positions. Full self-attention sees past and future frames. Temporal mean.",
  ],
  "cnn-transformer-v1": [
    "1D CNN + Transformer",
    "A centered three-frame convolution with GELU precedes sinusoidal positions and full self-attention. Temporal mean.",
  ],
  "mamba-v1": [
    "Genuine Mamba",
    "Causal depthwise convolution and a selective state-space scan with input-dependent time steps, reads and writes. SiLU gating and temporal mean.",
  ],
} satisfies Record<Family, [string, string]>;
export const ids = Object.keys(families) as Family[];
const valid = new Ajv().compile<Architecture>(schema);
export function preset(id: Family) {
  const value = generated[id];
  if (!valid(value)) throw Error("Invalid registry preset");
  return value;
}
export const schedule = {
  optimizer: "adam",
  learning_rate: 0.0003,
  batch_size: 32,
  patience: 8,
  monitor: "val_accuracy",
  threads: 1,
  epochs: 30,
  seeds: [42],
};
export type Options = { architecture: Architecture; training: typeof schedule };
export type Binding = {
  processed_id: string;
  dataset_version: string;
  output_sha256: string;
  split: string;
  order: string;
  eligible_sha256: string;
  sources: string;
  code: string;
  adapter: string;
  permission: string;
  statistics: null;
  dtype: string;
  label_order: string[];
  features: {
    plan_sha256: string;
    shape: number[];
    channels: string[];
    streams: string[];
    primary: string;
    max_gap_us: number;
    max_age_us: number;
    requires_mask: boolean;
  };
};
export type Version = {
  id: string;
  ordinal: number;
  job: string;
  processed_id: string;
  sha256: string;
  inherited: boolean;
  options: Options;
};
export type Workspace = {
  job: string | null;
  binding: Binding | null;
  fingerprint: string | null;
  problem: string | null;
  train: number;
  validation: number;
  history: Version[];
};
const projected = describe(baseline);
const labels = ["hello", "no", "please", "thank you", "yes"];
export function compatible(b: Binding) {
  const f = b.features;
  return (
    b.processed_id &&
    b.statistics === null &&
    b.dtype === "float32-le" &&
    [
      b.dataset_version,
      b.output_sha256,
      b.split,
      b.order,
      b.eligible_sha256,
      b.sources,
      b.code,
      b.adapter,
      b.permission,
    ].every((v) => /^[a-f0-9]{64}$/.test(v)) &&
    f.plan_sha256 === digest(baseline) &&
    f.primary === baseline.primary &&
    f.max_gap_us === baseline.max_gap_us &&
    f.max_age_us === baseline.max_age_us &&
    f.requires_mask === false &&
    JSON.stringify([f.shape, f.streams, f.channels, b.label_order]) ===
      JSON.stringify([projected.shape, projected.streams, projected.channels, labels])
  );
}
interface Bounds {
  minimum: number;
  maximum?: number;
  exclusiveMaximum?: number;
}
export function bounds(id: Family, key: string): Bounds | undefined {
  const defs = schema.$defs;
  const properties: Record<string, unknown> =
    id === "mamba-v1"
      ? defs.Mamba.properties
      : id === "gru-v1"
        ? defs.GRU.properties
        : defs.Encoder.properties;
  const value = properties[key];
  return value && typeof value === "object" && "minimum" in value ? (value as Bounds) : undefined;
}
export function parseSeeds(value: string) {
  return value.split(",").map((x) => (/^\d+$/.test(x.trim()) ? Number(x) : NaN));
}
export function issue(architecture: unknown, t: typeof schedule) {
  if (!valid(architecture)) {
    const a = architecture as Partial<Architecture> | null;
    if (
      a &&
      (a.id === "transformer-v1" || a.id === "cnn-transformer-v1") &&
      a.width &&
      a.heads &&
      a.width % a.heads
    )
      return "Encoder width must be divisible by the number of heads.";
    return "Use the displayed ranges. Only dropout accepts fractional values.";
  }
  const { epochs, seeds, ...fixed } = t;
  if (
    Object.keys(fixed).length !== 6 ||
    Object.entries(fixed).some(([k, v]) => schedule[k as keyof typeof schedule] !== v)
  )
    return "Use the validated worker schedule.";
  if (!Number.isInteger(epochs) || epochs < 1 || epochs > 30) return "Choose 1 to 30 epochs.";
  if (
    !seeds.length ||
    seeds.length > 8 ||
    new Set(seeds).size !== seeds.length ||
    seeds.some((v) => !Number.isInteger(v) || v < 0 || v >= 2 ** 32)
  )
    return "Enter 1 to 8 different seeds from 0 to 4294967295, separated by commas.";
  return null;
}
export function same(a: Architecture, b: Architecture) {
  return JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());
}
// Trainable scalars for the frozen 126-channel, five-label head in training/graphs.py.
export function parameters(a: Architecture) {
  switch (a.id) {
    case "dense-459-v1":
      return 34054;
    case "tcn-439-v1":
      return 198021;
    case "lstm-417-v1":
      return 262918;
    case "gru-v1":
      return (
        3 * a.width * (126 + a.width + 2 + (a.depth - 1) * (2 * a.width + 2)) + 5 * a.width + 5
      );
    case "transformer-v1":
    case "cnn-transformer-v1": {
      const w = a.width;
      return (
        ((a.id === "cnn-transformer-v1" ? 378 : 126) + 1) * w +
        a.depth * (4 * w * w + 9 * w + 2 * w * a.ff_width + a.ff_width) +
        7 * w +
        5
      );
    }
    case "mamba-v1": {
      const w = a.width;
      return (
        132 * w +
        5 +
        a.depth *
          (w + w * a.expansion * (3 * w + a.kernel_size + 3 + 2 * a.dt_rank + 3 * a.state_size))
      );
    }
  }
}
