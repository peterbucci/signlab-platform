import { matches } from "virtual:studio-validators";
import { describe, digest, requiresMask, type FeaturePlan, type Preview } from "./contract";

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
