import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../app/Icon";
import { Status } from "../../app/Controls";
import { type Study, type Source } from "./records";
import { progress } from "./progress";
export function Dashboard({
  items,
  current,
  sources,
  create,
  sample,
  busy,
  children,
}: {
  items: Study[];
  current?: Study;
  sources: Source[];
  sample?: () => void;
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
          {sample && (
            <button disabled={busy} onClick={sample}>
              {busy ? "Preparing sample…" : "Create sample experiment"}
            </button>
          )}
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
          {rows.map(({ item, step, source }) => (
            <div className={"item" + (current === item ? " selected" : "")} key={item.id}>
              <div>
                <a href={"#experiments/" + item.experiment_id}>{item.name}</a>
                <small>
                  {source?.dataset ?? "Choose a dataset"} · Revision {item.revision}
                  {source?.origin === "synthetic" ? " · Generated" : ""}
                </small>
              </div>
              <div>
                <strong>{step.action}</strong>
                <small>
                  {step.status === "Blocked"
                    ? item.preparationBlock
                    : step.done + " of 7 completed"}
                </small>
              </div>
              <Status>{step.status}</Status>
              <a
                className="btn"
                href={step.href}
                aria-label={
                  (step.done === 7
                    ? "View results for "
                    : step.status === "Blocked"
                      ? "Review "
                      : "Resume ") + item.name
                }
              >
                {step.done === 7 ? "View results" : step.status === "Blocked" ? "Review" : "Resume"}{" "}
                <Icon name="arrow" />
              </a>
            </div>
          ))}
          {!rows.length && (
            <p role="status">
              {items.length
                ? "No experiments match your filter."
                : "Create your first experiment to select a dataset."}
            </p>
          )}
        </div>
      )}
      {sample && (
        <p className="space">
          Samples use generated inputs to verify the workflow. Scores do not measure sign
          recognition.
        </p>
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
