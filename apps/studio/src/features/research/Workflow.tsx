import type { ReactNode } from "react";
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
        const enabled = item && i <= done;
        const ready = i === done;
        const text =
          labels?.[i] ??
          (i < done
            ? i === 1 && item?.reuse_job
              ? "Reused"
              : "Completed"
            : ready
              ? (saved?.status ?? "Start")
              : "Blocked");
        return (
          <a
            key={name}
            title={stages[i]}
            href={enabled ? routeFor(item, i) : undefined}
            aria-disabled={enabled ? undefined : true}
            className={(i < done ? "done " : "") + (ready ? "now" : "")}
            aria-current={i === current ? "step" : undefined}
          >
            <span className="point">{i < done ? <Icon name="check" size={16} /> : i + 1}</span>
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
    <div className="box stack lineage">
      <div className="between">
        <h2>Data lineage</h2>
        <Icon name="branch" />
      </div>
      <p>
        {item.name} · Revision {item.revision}
      </p>
      <div className="trail">
        <div>
          <div className="eyebrow">EXP-{item.experiment_id.slice(0, 8)}</div>
          <a href={routeFor(item, 0)}>Experiment</a>
          <small>
            {item.copied_from
              ? "Copied from " + item.copied_from.slice(0, 8)
              : "Saved revision " + item.id.slice(0, 8)}
          </small>
        </div>
        {item.version_id && (
          <div>
            <div className="eyebrow">DS-{item.version_id.slice(0, 8)}</div>
            <a href="#datasets">Dataset</a>
            <small>Registered version</small>
          </div>
        )}
        {job && (
          <div>
            <div className="eyebrow">JOB-{job.slice(0, 8)}</div>
            <a href={"#jobs/" + job}>Landmarks</a>
            <small>
              {item.streams.join(" + ")} · {item.reuse_job ? "Reused" : item.job?.status}
            </small>
          </div>
        )}
        {[
          "Processed inputs",
          "Model configuration",
          "Training runs",
          "Independent report",
          "Registration",
        ]
          .slice(0, Math.max(progress(item).done - 2, 0))
          .map((name, index) => {
            const i = index + 2;
            return (
              <div key={name}>
                <div className="eyebrow">{steps[i]}</div>
                <a href={routeFor(item, i)}>{name}</a>
                <small>{i === 6 ? "Private" : "View saved details"}</small>
              </div>
            );
          })}
      </div>
    </div>
  );
}

const headings = [
  ["Dataset", "Choose a registered version and review its permissions."],
  ["Extraction", "Choose the landmark streams for this experiment."],
  ["Preprocessing", "Build model-ready sequences from registered landmarks."],
  ["Model", "Inspect the processed inputs and save a versioned configuration."],
  ["Training", "Schedule seeds and follow each run from its saved configuration."],
  ["Evaluation", "Choose a registered checkpoint and freeze the independent protocol."],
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
    <div className="between heading">
      <div>
        <div className="eyebrow">
          {item.name} / Step {index + 1} of 7
        </div>
        <h1>{headings[index]?.[0]}</h1>
        <p className="lead">{headings[index]?.[1]}</p>
      </div>
      <div className="vrow">
        {children}
        {index > 0 && (
          <a className="btn" href={routeFor(item, 0)}>
            Experiment overview
          </a>
        )}
      </div>
    </div>
  );
}
