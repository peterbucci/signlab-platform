import { stages, steps, type Study } from "./records";

const routes = ["", "/extract", "/prepare", "/model", "/train", "/evaluate", "/register"];
export const routeFor = (item: Study, index: number) =>
  "#experiments/" + item.experiment_id + routes[index];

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
    done === 7 ? "Completed" : job ? job.charAt(0).toUpperCase() + job.slice(1) : "Ready";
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
