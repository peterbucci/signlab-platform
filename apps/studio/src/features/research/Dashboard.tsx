import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../app/Icon";
import { type Study, type Source, steps } from "./records";
import { progress } from "./progress";
import "./dashboard.css";

const stageNames = [
  "Dataset",
  "Extraction",
  "Preprocessing",
  "Model",
  "Training",
  "Evaluation",
  "Registration",
];
const readyLabels = [
  "Ready to select a dataset",
  "Ready for extraction",
  "Ready for preprocessing",
  "Ready to configure a model",
  "Ready for training",
  "Ready for evaluation",
  "Ready for registration",
];

function workflowLabel(step: ReturnType<typeof progress>) {
  if (step.done === steps.length) return "Completed";
  if (step.status === "Ready") return readyLabels[step.step] ?? step.action;
  if (step.status === "Configure") return "Configure extraction";
  return `${stageNames[step.step] ?? step.action} ${step.status.toLowerCase()}`;
}

export function Dashboard({
  items,
  current,
  sources,
  create,
  busy,
  children,
}: {
  items: Study[];
  current?: Study;
  sources: Source[];
  busy?: boolean;
  create?: () => void;
  children?: ReactNode;
}) {
  const [search, filter] = useState("");
  const rows = items
    .map((item) => ({
      item,
      step: progress(item),
      source: sources.find((s) => s.id && s.id === item.version_id),
    }))
    .filter(({ item, source }) =>
      [item.name, source?.dataset].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
    );
  return (
    <>
      <div className="heading between">
        <h1>Experiments</h1>
        <div className="vrow">
          <button className="primary" disabled={!create || busy} onClick={create}>
            <Icon name="plus" />
            New experiment
          </button>
        </div>
      </div>
      {children ?? (
        <div className="box experiments">
          <div className="between">
            <h2>All experiments ({items.length})</h2>
            <input
              type="search"
              aria-label="Filter experiments"
              placeholder="Filter by name or dataset"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          {rows.map(({ item, step, source }) => {
            const action =
              step.done === steps.length
                ? "View results"
                : step.status === "Blocked"
                  ? "Review"
                  : "Resume";
            const completed = `${step.done} of ${steps.length} stages complete`;
            return (
              <div className={"item" + (current === item ? " selected" : "")} key={item.id}>
                <div className="experiment-identity">
                  <a href={"#experiments/" + item.experiment_id}>{item.name}</a>
                  <small>
                    {source?.dataset ?? "Choose a dataset"}
                    {item.draft ? " · Draft" : ""}
                  </small>
                  {source?.origin === "synthetic" && (
                    <span className="tag experiment-origin">Synthetic data</span>
                  )}
                </div>
                <div className="experiment-workflow" data-status={step.status}>
                  <strong>{workflowLabel(step)}</strong>
                  <progress
                    className="experiment-progress"
                    value={step.done}
                    max={steps.length}
                    aria-label={`Workflow progress for ${item.name}`}
                    aria-valuetext={completed}
                  />
                  <small>{completed}</small>
                  {step.status === "Blocked" && (
                    <small className="experiment-blocked">{item.preparationBlock}</small>
                  )}
                </div>
                <a
                  className="btn"
                  href={step.href}
                  aria-label={
                    (action === "View results" ? "View results for " : action + " ") + item.name
                  }
                >
                  {action} <Icon name="arrow" />
                </a>
              </div>
            );
          })}
          {!rows.length && (
            <p role="status">
              {items.length
                ? "No experiments match your filter."
                : "Create your first experiment to select a dataset."}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function Create({
  submit,
  close,
  busy,
  source,
  error,
  valid,
}: {
  submit: (name: string, id: string) => void;
  close: () => void;
  busy: boolean;
  source?: Source;
  error: string;
  valid: (name: string) => boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, edit] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="newTitle"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid(name)) submit(name, id);
        }}
      >
        <div className="between">
          <h2 id="newTitle">New experiment</h2>
          <button type="button" className="solo" disabled={busy} aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <label>
          Experiment name
          <input
            maxLength={56}
            required
            value={name}
            onChange={(e) => edit(e.target.value)}
            placeholder="e.g. Hand motion baseline"
          />
        </label>
        {name && !valid(name) && (
          <p role="alert">
            Start with a letter or digit. Use letters, numbers, spaces, underscores and hyphens.
          </p>
        )}
        <p>
          {source
            ? "Dataset · " + source.dataset + " · " + source.id?.slice(0, 8)
            : "You can select a dataset after creating the experiment."}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="vrow">
          <button className="btn primary" disabled={!valid(name) || busy}>
            Create experiment
          </button>
          <button className="btn" type="button" onClick={close} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
