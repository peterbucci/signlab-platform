import { channels, type FeaturePlan, type Group } from "./contract";
import { pointName } from "./landmarks";

const references: Record<string, string> = {
  image: "image origin",
  shoulders: "shoulder midpoint",
  torso: "torso center",
  "primary-wrist": "primary wrist",
  "secondary-wrist": "secondary wrist",
};

function targets(group: Group) {
  switch (group.points.join(",")) {
    case "primary.0,secondary.0":
      return "Both wrists";
    case "pose.11,pose.12,pose.13,pose.14":
      return "Shoulders and elbows";
    case "pose.11,pose.12,pose.23,pose.24":
      return "Shoulders and hips";
    default:
      return group.points.map(pointName).join(", ");
  }
}

function measure(group: Group) {
  if (group.kind === "position") {
    const origin = references[group.reference] ?? pointName(group.reference).toLowerCase();
    const measurement = ["position", "velocity", "acceleration"][group.derivative];
    return group.axes.toUpperCase() + " " + measurement + " relative to " + origin;
  }
  const kind =
    group.kind === "distance" ? group.axes.toUpperCase() + " distance" : "Angle components";
  return kind + ["", " · Rate of change", " · Acceleration"][group.derivative];
}

// Keep the same order as the model input. Each desktop group has two equal blocks.
export function breakdown(plan: FeaturePlan) {
  return plan.groups.flatMap((group, index) => {
    const count = channels(group, index).length;
    if (group.kind.startsWith("desktop-")) {
      const name = group.hand === "primary" ? "Primary hand" : "Secondary hand";
      return ["XYZ positions", "XYZ velocities"].map((detail) => ({
        name,
        detail,
        count: count / 2,
      }));
    }
    return [{ name: targets(group), detail: measure(group), count }];
  });
}
