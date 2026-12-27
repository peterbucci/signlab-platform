import { valid } from "virtual:studio-validators";
import generated from "../../../../../packages/contracts/architectures/presets.json";
import schema from "../../../../../packages/contracts/architectures/schema.json";
import type { Architecture } from "../../../../../packages/contracts/architectures/types";
import { baseline, describe, digest } from "../plans/contract";

export type { Architecture };
export type Family = Architecture["id"];
export const families = {
  "dense-459-v1": [
    "Dense + Attention",
    "Reads each frame independently, then gives more weight to frames with distinctive hand shapes or movements.",
  ],
  "tcn-439-v1": [
    "TCN",
    "Looks back over progressively longer stretches of the clip to recognize how short movements combine into a sign.",
  ],
  "lstm-417-v1": [
    "LSTM",
    "Carries a memory of earlier movements from frame to frame. Attention then highlights the moments that best identify the sign.",
  ],
  "gru-v1": [
    "GRU",
    "Decides what to keep or replace in a running summary of the movement. It uses the final summary to identify the sign.",
  ],
  "transformer-v1": [
    "Transformer",
    "Compares each frame with every other frame, so it can connect movements at the start and end of a sign.",
  ],
  "cnn-transformer-v1": [
    "1D CNN + Transformer",
    "First detects short movements across neighboring frames. A Transformer then compares those patterns across the whole sign.",
  ],
  "mamba-v1": [
    "Mamba",
    "Tracks short bursts of movement and learns how long to remember each detail as the sign unfolds.",
  ],
} satisfies Record<Family, [string, string]>;
export const ids = Object.keys(families) as Family[];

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
// An ordinal is immutable within one experiment revision, including inherited versions.
export function selectedOrdinal(revision: string) {
  const value = Number(sessionStorage.getItem("signlab.configuration." + revision));
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
export function rememberConfiguration(revision: string, ordinal: number) {
  sessionStorage.setItem("signlab.configuration." + revision, String(ordinal));
}

export function matchesOptions(a: Options, b: Options) {
  return same(a.architecture, b.architecture) && same(a.training, b.training);
}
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
export function verifiedInput(data: Workspace) {
  if (data.problem || !data.job || !data.fingerprint || !data.binding || !compatible(data.binding))
    return null;
  return { job: data.job, binding: data.binding, fingerprint: data.fingerprint };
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
export function same<T extends Architecture | typeof schedule>(a: T, b: T) {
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
