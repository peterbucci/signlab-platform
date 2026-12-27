import { stages, steps, type Source, type Study } from "./records";

const routes = ["", "/extract", "/prepare", "/model", "/train", "/evaluate", "/register"];
export const routeFor = (item: Study, index: number) =>
  "#experiments/" + item.experiment_id + routes[index];

// Only use the catalog projection for navigation. The worker revalidates all inputs.
export function preparationBlock(item: Study, sources: Source[]) {
  const source = sources.find((s) => s.id && s.id === item.version_id);
  const batch = source?.batches.find((b) => b.job === (item.reuse_job ?? item.job?.id));
  if (!batch) return "Registered streams unavailable";
  if (!source?.train || !source.validation)
    return "Development permission and grouped split required";
  if (
    !item.streams.includes("hands") ||
    !batch.units.some((u) => u.stream === "hands" && u.detected >= 10)
  )
    return "Usable hand landmarks required";
  if (batch.units.some((u) => u.stream === "hands" && !u.detected))
    return "Missing hand detections";
  return undefined;
}
export function progress(item: Study) {
  const done = item.evaluated
    ? 7
    : item.trained
      ? 5
      : item.configured
        ? 4
        : item.preparing === "registered"
          ? 3
          : item.reuse_job || item.job?.status === "succeeded"
            ? 2
            : item.version_id
              ? 1
              : 0;
  const job =
    done === 5 ? item.scoring : done === 2 ? item.preparing : done === 1 ? item.job?.status : null;
  const status =
    done === 7
      ? "Completed"
      : done === 2 && item.preparationBlock
        ? "Blocked"
        : job === "queued"
          ? "Waiting"
          : job
            ? job.charAt(0).toUpperCase() + job.slice(1)
            : done === 1 && !item.streams.length
              ? "Configure"
              : "Ready";
  const step = Math.min(done, 6);
  return {
    done,
    status,
    step,
    action: steps[step],
    hint: stages[step],
    href: routeFor(item, step),
  };
}
