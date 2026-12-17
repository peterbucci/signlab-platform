import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import Ajv from "ajv";
import generated from "../../../../../packages/contracts/features/presets.json";
import schema from "../../../../../packages/contracts/features/schema.json";
import type { FeaturePlan, Group, Preview } from "../../../../../packages/contracts/features/types";

export type { FeaturePlan, Group, Preview };
export const fields = schema.properties;
export const groupFields = schema.$defs.Group.properties;
// Studio always edits fully expanded plans. Python also accepts omitted defaults on input.
const validStructure = new Ajv().compile<FeaturePlan>({
  ...schema,
  required: Object.keys(fields),
  $defs: { Group: { ...schema.$defs.Group, required: Object.keys(groupFields) } },
});

export function isPlan(value: unknown): value is FeaturePlan {
  return validStructure(value) && !problem(value);
}

function preset(value: unknown): FeaturePlan {
  if (!isPlan(value)) throw Error("Invalid generated plan");
  return value;
}

const topKeys = [...Object.keys(fields), ...Object.keys(groupFields)].sort();
export const presets = Object.entries(generated).map(([name, value]) => ({
  name,
  plan: preset(value),
}));
export const baseline = preset(generated.A);

export function digest(plan: FeaturePlan) {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(plan, topKeys))));
}

export function newGroup(kind: Group["kind"]): Group {
  const defaults = Object.fromEntries(
    Object.entries(groupFields).flatMap(([key, v]) => ("default" in v ? [[key, v.default]] : [])),
  );
  const points =
    kind === "orientation"
      ? ["primary.0", "primary.9", "pose.11", "pose.12"]
      : kind === "distance"
        ? ["primary.0", "primary.9"]
        : kind === "position"
          ? ["primary.0"]
          : [];
  const draft: unknown = { ...baseline, groups: [{ ...defaults, kind, points }] };
  if (!validStructure(draft) || !draft.groups[0]) throw Error("Invalid group defaults");
  return draft.groups[0];
}

export function problem(plan: FeaturePlan): string | undefined {
  if (!validStructure(plan)) {
    const error = validStructure.errors?.[0];
    if (error?.instancePath.includes("points"))
      return "Use primary.0–20, secondary.0–20 or pose.0–32, separated by commas.";
    return [error?.instancePath, error?.message].join(" ");
  }
  if (plan.max_age_us > plan.max_gap_us) return "Maximum age must be within the gap limit.";
  const seen = new Set<string>();
  const hands = new Set<string>();
  for (const [index, g] of plan.groups.entries()) {
    const location = "Group " + (index + 1) + " · ";
    const key = JSON.stringify(g, topKeys);
    if (seen.has(key)) return location + "This group already exists.";
    seen.add(key);
    if (g.kind.startsWith("desktop-")) {
      if (hands.has(g.hand)) return location + "Use only one desktop group per hand.";
      hands.add(g.hand);
      if (
        g.points.length ||
        g.reference !== "image" ||
        g.scale !== "none" ||
        g.axes !== "xy" ||
        g.derivative
      )
        return location + "Desktop groups only support hand selection.";
      continue;
    }
    if (g.hand !== "primary" || !g.points.length)
      return location + "Choose a landmark using its stream and number.";
    const [a, b, c, d] = g.points;
    if (g.kind === "orientation") {
      if (g.points.length !== 4 || a === b || c === d || g.axes !== "xy" || g.scale !== "none")
        return location + "Choose two XY vectors with distinct endpoints in each pair.";
    } else if (new Set(g.points).size !== g.points.length)
      return location + "Choose distinct landmarks.";
    if (g.kind === "distance" && g.points.length !== 2)
      return location + "Distance requires two points.";
    if (g.kind !== "position" && g.reference !== "image")
      return location + "Only positions can set the reference.";
    if (g.axes === "xyz") {
      const origins = new Set(g.points.map((p) => p.split(".")[0]));
      if (g.reference !== "image")
        origins.add(
          ["shoulders", "torso"].includes(g.reference)
            ? "pose"
            : g.reference.split(".")[0]?.replace("-wrist", ""),
        );
      if (origins.size !== 1)
        return location + "Use XY when points and reference span different depth origins.";
    }
  }
}

function channels(g: Group, index: number) {
  const prefix = "g" + index + ".d" + g.derivative;
  if (g.kind === "distance") return [prefix + ".distance"];
  if (g.kind === "orientation") return [prefix + ".cos", prefix + ".sin"];
  if (g.kind === "position")
    return g.points.flatMap((p) => [...g.axes].map((axis) => [prefix, p, axis].join(".")));
  return ["position", "velocity"].flatMap((motion) =>
    Array.from({ length: 21 }, (_, i) =>
      [..."xyz"].map((axis) => [g.hand, i, motion, axis].join(".")),
    ).flat(),
  );
}

export function describe(plan: FeaturePlan) {
  const ordered = plan.groups.flatMap(channels);
  const pose = plan.groups.some(
    (g) =>
      ["shoulders", "torso"].includes(g.reference) ||
      g.scale === "shoulder-width" ||
      [...g.points, g.reference].some((p) => p.startsWith("pose.")),
  );
  return {
    streams: pose ? ["hands", "pose"] : ["hands"],
    shape: [30, ordered.length],
    channels: ordered,
  };
}

export function requiresMask(plan: FeaturePlan) {
  return plan.groups.some((g) => g.hand === "secondary" || !g.kind.startsWith("desktop-"));
}

export function binding(plan: FeaturePlan) {
  const hash = digest(plan);
  if (hash === digest(baseline)) return "Desktop v2";
  if (hash === digest(preset(generated.v1))) return "Desktop v1";
  return "Requires a model trained for this exact plan.";
}
