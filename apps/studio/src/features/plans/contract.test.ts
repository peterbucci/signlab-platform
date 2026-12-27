import { describe as suite, expect, test } from "vitest";
import layouts from "../../../../../packages/contracts/features/layouts.json";
import {
  baseline,
  binding,
  describe,
  digest,
  isPlan,
  newGroup,
  presets,
  problem,
} from "./contract";
import { verifyPreview } from "./preview";
import { breakdown } from "./breakdown";

suite("Python contract parity", () => {
  test.each(presets)("$name accounts for every channel in the breakdown", ({ name, plan }) => {
    const rows = breakdown(plan);
    expect(rows.reduce((n, row) => n + row.count, 0)).toEqual(
      layouts[name as keyof typeof layouts].shape[1],
    );
    if (name === "D") {
      expect(rows.map((row) => row.count)).toEqual([63, 63, 2, 2, 8, 8, 63, 63, 2, 2, 4, 4, 4]);
      expect(rows.at(-1)?.detail).toContain("right mouth corner");
    }
  });
  test.each(presets)(
    "$name matches the generated digest, streams, shape and ordered channels",
    ({ name, plan }) => {
      expect({ ...describe(plan), plan_sha256: digest(plan) }).toEqual(
        layouts[name as keyof typeof layouts],
      );
    },
  );
  test("same shape does not imply model compatibility", () => {
    expect(binding(baseline)).toBe("Desktop v2");
    expect(binding({ ...baseline, groups: [newGroup("desktop-v1")] })).toBe("Desktop v1");
    expect(binding({ ...baseline, max_age_us: 100 })).toContain("exact plan");
    expect(binding({ ...baseline, primary: "left" })).toContain("exact plan");
    const rawHands = {
      ...baseline,
      groups: ["primary", "secondary"].map((stream) => ({
        ...newGroup("position"),
        points: Array.from({ length: 21 }, (_, i) => stream + "." + i),
        axes: "xyz" as const,
      })),
    };
    expect(isPlan(rawHands)).toBe(true);
    expect(describe(rawHands).shape).toEqual([30, 126]);
    expect(binding(rawHands)).toContain("exact plan");
  });
});

test("validation rejects unknown fields, partial plans, unsupported timing, duplicate groups and geometry", () => {
  const point = newGroup("position");
  expect(isPlan({ ...baseline, extra: true })).toBe(false);
  expect(isPlan({ groups: [{ kind: "position" }] })).toBe(false);
  expect(isPlan({ ...baseline, max_age_us: 600, max_gap_us: 500 })).toBe(false);
  for (const groups of [
    [],
    [...baseline.groups, newGroup("desktop-v1")],
    [point, point],
    [{ ...point, points: ["pose.033"] }],
    [{ ...point, points: ["primary.21"] }],
    [{ ...point, axes: "xyz", reference: "shoulders" }],
    [{ ...newGroup("distance"), points: ["pose.0", "pose.0"] }],
    [{ ...newGroup("orientation"), points: ["pose.0", "pose.0", "primary.0", "primary.1"] }],
  ]) {
    expect(isPlan({ ...baseline, groups })).toBe(false);
  }
  expect(
    problem({ ...baseline, groups: [{ ...point, axes: "xyz", reference: "primary-wrist" }] }),
  ).toBeUndefined();
});

test("a report must match the exact recipe, layout and valid counts", () => {
  const preview = {
    ...layouts.A,
    format: "signlab-feature-preview/1",
    valid: 3710,
    total: 3780,
    excluded: 0,
    estimated_bytes: 15120,
    stages: [{ name: "sample", shape: [1, 2], valid: 1, total: 2 }],
  };
  expect(verifyPreview(baseline, preview)).toEqual(preview);
  for (const patch of [
    { plan_sha256: layouts.v1.plan_sha256 },
    { streams: ["hands", "pose"] },
    { shape: [15, 252] },
    { shape: [64, 126] },
    { excluded: 1 },
    { estimated_bytes: 15119 },
    { channels: [...preview.channels].reverse() },
    { valid: -1 },
    { total: 3779 },
    { stages: [{ name: "bad", shape: [1], valid: 2, total: 1 }] },
  ]) {
    expect(() => verifyPreview(baseline, { ...preview, ...patch })).toThrow();
  }
});

test("a masked estimate includes one byte per value and 64-bit frame timestamps", () => {
  const plan = { ...baseline, groups: [newGroup("position")] };
  const preview = {
    ...describe(plan),
    format: "signlab-feature-preview/1",
    plan_sha256: digest(plan),
    valid: 0,
    total: 60,
    excluded: 1,
    estimated_bytes: 20 * (60 * 5 + 30 * 8),
    stages: [],
  };
  expect(verifyPreview(plan, preview)).toEqual(preview);
  expect(() => verifyPreview(plan, { ...preview, estimated_bytes: 60 * 4 })).toThrow();
});
