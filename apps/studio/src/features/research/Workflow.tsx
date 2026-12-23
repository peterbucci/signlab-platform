import type { ReactNode } from "react";
import { Identifier } from "../../app/Controls";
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

export function Lineage({ item }: { item: Study }) {
  const job = item.reuse_job ?? item.job?.id;
  return (
    <details className="lineage">
      <summary>Data lineage · Revision {item.revision}</summary>
      <dl>
        {Object.entries({
          Experiment: item.experiment_id,
          Revision: item.id,
          "Copied from": item.copied_from,
          "Dataset version": item.version_id,
          "Extraction job": job,
        }).map(
          ([key, value]) =>
            value && (
              <div key={key}>
                <dt>{key}</dt>
                <dd>
                  <Identifier>{value}</Identifier>
                </dd>
              </div>
            ),
        )}
      </dl>
      <div className="vrow">
        {job && <a href={"#jobs/" + job}>Extraction history</a>}
        {steps.slice(2, progress(item).done).map((name, i) => (
          <a key={name} aria-label={enabled ? name + " " + text : undefined} href={routeFor(item, i + 2)}>
            {name}
          </a>
        ))}
      </div>
    </details>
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
}: {
  item: Study;
  index: number;
  children?: ReactNode;
}) {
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
        <h1>{headings[index]}</h1>
      </div>
      <div className="vrow">{children}</div>
    </div>
  );
}
