import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type Glyph } from "../../app/Icon";
import { type Study, type Source } from "./records";
import { progress } from "./progress";
import { Workflow } from "./Workflow";

function Mesh() {
  return (
    <svg
      aria-hidden="true"
      className="mesh"
      viewBox="0 0 360 220"
      preserveAspectRatio="xMidYMid slice"
    >
      {Array.from({ length: 15 }, (_, i) => (
        <path
          key={i}
          d={
            "M-12 " +
            (205 + i * 4) +
            " C115 " +
            (202 - i * 16) +
            " 130 " +
            (18 + i * 17) +
            " 245 " +
            (46 + i * 8) +
            " S368 0 400 4"
          }
          fill="none"
          stroke="#76d9bb"
          opacity={0.18 + i * 0.033}
          strokeWidth="1.35"
        />
      ))}
      <g fill="#ffd097" stroke="#13463e" strokeWidth="3">
        {[46, 102, 158].map((cy) => (
          <circle key={cy} cx="245" cy={cy} r="6" />
        ))}
      </g>
    </svg>
  );
}
const resources: [Glyph, string, string, string][] = [
  ["db", "Datasets", "Choose a registered version", "#datasets"],
  ["cube", "Model registry", "Browse private checkpoints", "#library"],
  ["cam", "Camera lab", "Open local recognition tools", "#camera"],
];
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
  const next = current && progress(current);
  return (
    <>
      <div className="heading between">
        <div>
          <div className="eyebrow">Private workspace</div>
          <h1>Experiments</h1>
          <p className="lead">
            {create
              ? "Choose an experiment to resume its workflow."
              : "Connect to load your private experiments and resources."}
          </p>
        </div>
        {sample && (
          <div className="stack">
            <button className="btn" disabled={busy} onClick={sample}>
              {busy ? "Preparing sample…" : "Create sample experiment"}
            </button>
            <small>Generated data · workflow checks only</small>
          </div>
        )}
        <button className="btn primary" disabled={!create || busy} onClick={create}>
          <Icon name="plus" />
          New experiment
        </button>
      </div>
      <div className="hero">
        <Mesh />
        <div className="stack">
          {current && next ? (
            <>
              <div>
                <div className="eyebrow">
                  EXP-{current.experiment_id.slice(0, 8)} · {next.done} of 7 complete ·{" "}
                  {next.status}
                </div>
                <h2>{current.name}</h2>
                <p>
                  {next.done === 7
                    ? "View the registered checkpoint and independent report."
                    : next.hint}
                </p>
              </div>
              <div className="vrow">
                <a className="btn" href={next.href}>
                  {next.done === 7
                    ? "Review registration"
                    : "Continue to " + (next.step === 2 ? "preprocessing" : next.action)}
                  <Icon name="arrow" />
                </a>
                <a className="btn secondary" href={"#experiments/" + current.experiment_id}>
                  View lineage
                </a>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="eyebrow">Guided workflow · Seven stages</div>
                <h2>{create ? "Start your first experiment" : "Your experiment workspace"}</h2>
                <p>
                  {create
                    ? "Name your experiment and choose a registered dataset."
                    : "From raw landmarks to a registered model, keep each step linked to its inputs."}
                </p>
              </div>
              <div className="vrow">
                {create ? (
                  <a className="btn" href="#datasets">
                    Choose a dataset
                    <Icon name="arrow" />
                  </a>
                ) : (
                  <a className="btn" href="#plans">
                    Explore feature plans
                    <Icon name="arrow" />
                  </a>
                )}
                <a className="btn secondary" href="#grid">
                  View research
                </a>
              </div>
            </>
          )}
        </div>
      </div>
      <Workflow item={current} />
      <div className="cols">
        <div className="box">
          {children ?? (
            <>
              <div className="between">
                <h2>
                  All experiments <small>({items.length})</small>
                </h2>
                <a href="#compare">Compare runs</a>
              </div>
              {items.length === 0 && (
                <p>
                  No saved experiments yet. Use New experiment to get started. For generated
                  development inputs, run <code>python tools/studio.py prepare-fixtures</code> and
                  review the sources in Datasets.
                </p>
              )}
              {items.map((item, index) => {
                const step = progress(item);
                const source = sources.find((s) => s.id !== null && s.id === item.version_id);
                return (
                  <a
                    key={item.id}
                    href={"#experiments/" + item.experiment_id}
                    className={"item" + (item === current ? " selected" : "")}
                  >
                    <span className="num">{String(index + 1).padStart(2, "0")}</span>
                    <span>
                      <strong>{item.name}</strong>
                      <small>
                        {source?.dataset ?? "Choose a dataset"} · v{item.revision} · {step.action}
                      </small>
                    </span>
                    <span
                      className={
                        "pill " +
                        (step.done === 7 ? "good" : step.status === "Failed" ? "bad" : "info")
                      }
                    >
                      {step.status}
                    </span>
                  </a>
                );
              })}
            </>
          )}
        </div>
        <div className="stack">
          <div className="box">
            <div className="between">
              <h2>Use existing resources</h2>
            </div>
            {resources.map(([icon, name, description, href]) => (
              <a key={href} className="item" href={href}>
                <span className="num">
                  <Icon name={icon} />
                </span>
                <span>
                  <strong>{name}</strong>
                  <small>{description}</small>
                </span>
                <Icon name="arrow" />
              </a>
            ))}
          </div>
          <div className="box stack">
            <div className="eyebrow">Reviewed validation · #100</div>
            <h2>Models × inputs</h2>
            <p>
              Compare the seven architectures across three landmark layouts on the development
              split.
            </p>
            <a href="#grid">Explore the study →</a>
          </div>
        </div>
      </div>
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
