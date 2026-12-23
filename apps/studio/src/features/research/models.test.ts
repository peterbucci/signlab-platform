import { expect, test } from "vitest";
import { baseline, describe, digest } from "../plans/contract";
import { ids, issue, parameters, preset, schedule, parseSeeds, compatible } from "./models";

test("Matches the seven verified registry graphs", () => {
  expect(
    ids.map((id) => {
      const a = preset(id);
      expect(issue(a, schedule)).toBeNull();
      return parameters(a);
    }),
  ).toEqual([34054, 198021, 262918, 64997, 42053, 58181, 23957]);
});
test("Rejects ignored settings, historical alias, non-divisible heads and unsupported schedules", () => {
  const a = preset("dense-459-v1");
  for (const b of [
    { ...a, width: 128 },
    { id: "mamba" },
    { ...preset("transformer-v1"), heads: 3 },
    { ...preset("mamba-v1"), state_size: 0 },
    { ...preset("gru-v1"), dropout: 1 },
  ])
    expect(issue(b, schedule)).toBeTruthy();
  for (const patch of [
    { epochs: 0 },
    { epochs: 2.5 },
    { epochs: 31 },
    { optimizer: "sgd" },
    { batch_size: 1 },
    { patience: 3 },
    { learning_rate: 0.001 },
  ])
    expect(issue(a, { ...schedule, ...patch })).toBeTruthy();
  for (const value of ["", ",", "1,01", "1e3", "4294967296", "1,2,3,4,5,6,7,8,9"])
    expect(issue(a, { ...schedule, seeds: parseSeeds(value) })).toBeTruthy();
  expect(issue(a, { ...schedule, seeds: parseSeeds("0, 4294967295") })).toBeNull();
});
test("A shape match cannot replace the ordered plan and output vocabulary", () => {
  const h = "a".repeat(64);
  const features = {
    ...describe(baseline),
    primary: baseline.primary,
    max_gap_us: baseline.max_gap_us,
    max_age_us: baseline.max_age_us,
    plan_sha256: digest(baseline),
    requires_mask: false,
  };
  const input = {
    features,
    processed_id: "id",
    dataset_version: h,
    output_sha256: h,
    split: h,
    order: h,
    eligible_sha256: h,
    sources: h,
    code: h,
    adapter: h,
    permission: h,
    statistics: null,
    dtype: "float32-le",
    label_order: ["hello", "no", "please", "thank you", "yes"],
  };
  expect(compatible(input)).toBe(true);
  for (const patch of [
    { plan_sha256: h },
    { requires_mask: true },
    { primary: "left" },
    { channels: [...features.channels].reverse() },
    { streams: ["pose"] },
  ])
    expect(compatible({ ...input, features: { ...features, ...patch } })).toBeFalsy();
  expect(compatible({ ...input, label_order: input.label_order.reverse() })).toBeFalsy();
});
