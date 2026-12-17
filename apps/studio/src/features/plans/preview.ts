import Ajv from "ajv";
import { describe, digest, requiresMask, type FeaturePlan, type Preview } from "./contract";

const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const shape = { type: "array", items: count, minItems: 1, maxItems: 8 };
const text = { type: "string", minLength: 1, maxLength: 128 };
const strings = { type: "array", items: text };
function record(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    required: Object.keys(properties),
  };
}
const matches = new Ajv().compile<Preview>(
  record({
    format: { const: "signlab-feature-preview/1" },
    plan_sha256: text,
    streams: strings,
    shape,
    channels: strings,
    valid: count,
    total: count,
    excluded: { enum: [0, 1] },
    estimated_bytes: count,
    stages: { type: "array", items: record({ name: text, shape, valid: count, total: count }) },
  }),
);

export function verifyPreview(plan: FeaturePlan, input: unknown): Preview {
  const layout = describe(plan);
  if (
    !matches(input) ||
    input.plan_sha256 !== digest(plan) ||
    (["shape", "channels", "streams"] as const).some(
      (key) => JSON.stringify(input[key]) !== JSON.stringify(layout[key]),
    )
  )
    throw Error("Choose a worker preview for this exact plan.");
  for (const step of [input, ...input.stages]) {
    if (step.valid > step.total || step.shape.reduce((a, b) => a * b, 1) !== step.total)
      throw Error("Preview counts do not match the reported shape.");
  }
  const perClip = input.total * 4 + (requiresMask(plan) ? input.total + 8 * input.shape[0] : 0);
  if (
    input.estimated_bytes < perClip ||
    input.estimated_bytes % perClip ||
    (input.excluded && input.valid)
  )
    throw Error("Inconsistent sample summary.");
  return input;
}
