import type { ReactNode } from "react";
import { ExperimentActions } from "./ExperimentActions";
import { Icon } from "../../app/Icon";
import { steps, stages, type Study } from "./records";
import { progress, routeFor } from "./progress";

export function Workflow({
  item,
  current,
  labels,
  limit,
}: {
  item?: Study;
  current?: number;
  labels?: Record<number, string | undefined>;
  limit?: number;
}) {
  const saved = item ? progress(item) : undefined;
  const done = Math.min(limit ?? 7, saved?.done ?? 0);
  return (
    <div className="flow" role="group" aria-label="Experiment stages">
      {steps.map((name, i) => {
        const label = labels?.[i];
        const pending =
          label &&
          [
            "Running",
            "Retrying",
            "Waiting",
            "Cancelled",
            "Failed",
            "Unsaved",
            "Blocked",
            "Review",
            "Draft",
          ].includes(label);
        const complete = i < done && !pending;
        const text = pending
          ? label
          : complete
            ? "Completed"
            : i > done
              ? "Blocked"
              : (label ?? saved?.status ?? "Ready");
        const enabled = item && i <= done;
        return (
          <a
            key={name}
            aria-label={enabled ? name + " " + text : undefined}
            title={i === 2 && item?.preparationBlock ? item.preparationBlock : stages[i]}
            href={enabled ? routeFor(item, i) : undefined}
            aria-disabled={enabled ? undefined : true}
            className={complete ? "done" : undefined}
            data-status={text}
            aria-current={i === current ? "step" : undefined}
          >
            <span className="point">{complete ? <Icon name="check" size={16} /> : i + 1}</span>
            <span>
              {name}
              <small>{text}</small>
            </span>
          </a>
        );
      })}
    </div>
  );
}

const headings = [
  "Dataset",
  "Extraction",
  "Preprocessing",
  "Model",
  "Training",
  "Evaluation",
  "Registration",
];
export function StageHeading({
  item,
  index,
  children,
  title,
  next,
  dirty,
  lineage,
  nextLabel,
  beforeNext,
}: {
  item: Study;
  index: number;
  title?: string;
  children?: ReactNode;
  next?: boolean | string;
  dirty?: boolean;
  lineage?: ReactNode;
  nextLabel?: string;
  beforeNext?: ReactNode;
}) {
  const label = nextLabel ?? "Continue to " + steps[index + 1] + " →";
  return (
    <div className="heading between">
      <div className="crumbs">
        <a href="#experiments" aria-label="Experiments list">
          Experiments
        </a>
        <span>/</span>
        <a href={routeFor(item, 0)} aria-label="Experiment overview">
          {item.name}
        </a>
        <span>/</span>
        <h1>{title ?? headings[index]}</h1>
      </div>
      <div className="vrow stage-tools">
        <ExperimentActions item={item} dirty={dirty} lineage={lineage} />
        {beforeNext}
        {children ??
          (next !== undefined &&
            (next ? (
              <a
                className="btn primary"
                href={typeof next === "string" ? next : routeFor(item, index + 1)}
              >
                {label}
              </a>
            ) : (
              <button className="primary" disabled title={stages[index + 1]}>
                {label}
              </button>
            )))}
      </div>
    </div>
  );
}
