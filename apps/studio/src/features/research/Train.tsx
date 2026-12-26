import { Skeleton } from "../../app/Skeleton";
import { Icon } from "../../app/Icon";
import { InputLineage, TrainingData, TrainingDetails } from "./TrainingPanels";
import { Identifier } from "../../app/Controls";
import { Workflow, StageHeading } from "./Workflow";
import { useCallback, useEffect, useRef, useState } from "react";
import { request, Unpaired, state, terminal, type Summary } from "../../api/monitor";
import { Selected } from "../jobs/Monitor";
import { type Study } from "./records";
import {
  families,
  rememberConfiguration,
  selectedOrdinal,
  verifiedInput,
  type Family,
  type Workspace,
} from "./models";
import "./train.css";

interface Epoch {
  epoch: number;
  loss: number;
  accuracy: number;
  val_loss: number;
  val_accuracy: number;
  best: number;
}
interface Attempt {
  id: string;
  ordinal: number;
  started: string;
  ended: string | null;
  outcome: string | null;
  epochs: Epoch[];
}
interface Result {
  checkpoint: string;
  weights: string;
  size: number;
  initial: string;
  graph: string;
  parameters: number;
  reload_error: number;
  training_ms: number;
  output_sha256: string;
  order: string;
  runtime: { code: string; python: string; keras: string; tensorflow: string; numpy: string };
}
interface Run {
  job: Summary;
  schedule: string;
  seed: number;
  architecture: Family;
  ordinal: number;
  build: string;
  configuration_id: string;
  processed_id: string;
  split: string;
  plan: string;
  source: string;
  streams: string;
  stream_ids: string[];
  configuration_sha256: string;
  origin: string;
  total: number;
  attempts: Attempt[];
  model_id: string | null;
  checkpoint_id: string | null;
  result: Result | null;
}
export interface History {
  dataset: { name: string; source: string; origin: string } | null;
  runs: Run[];
}
interface Props {
  item: Study;
  denied: (missing: boolean) => void;
}
const pct = (n: number) => (n * 100).toFixed(1) + "%";
const short = (id: string) => id.slice(0, 8);
const runName = (run: Run) => families[run.architecture][0] + " · Seed " + run.seed;

function Chart({ rows, accuracy }: { rows: Epoch[]; accuracy: boolean }) {
  const keys = accuracy ? (["accuracy", "val_accuracy"] as const) : (["loss", "val_loss"] as const);
  const top = accuracy
    ? 1
    : Math.max(0.1, Math.ceil(Math.max(...rows.flatMap((r) => keys.map((k) => r[k]))) * 10) / 10);
  const x = (i: number) => 36 + (246 * i) / Math.max(1, rows.length - 1);
  const y = (v: number) => 126 - (108 * v) / top;
  const label = (v: number) => (accuracy ? Math.round(v * 100) + "%" : v.toFixed(2));
  const title = accuracy ? "Accuracy" : "Loss";
  return (
    <figure>
      <figcaption>{title}</figcaption>
      <svg
        role="img"
        aria-label={
          title + " across " + rows.length + " completed epochs. Exact values in epoch history."
        }
        viewBox="0 0 300 154"
      >
        {[0, top / 2, top].map((t) => (
          <g key={t}>
            <text x="31" y={y(t) + 4} textAnchor="end">
              {label(t)}
            </text>
            <path d={"M36 " + y(t) + " H282"} stroke="#ccdcd9" />
          </g>
        ))}
        {keys.map((k, i) => (
          <g key={k} className={i ? "validation" : "training"}>
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeDasharray={i ? "6 3" : undefined}
              points={rows.map((r, j) => x(j) + "," + y(r[k])).join(" ")}
            />
            {rows.map((r, j) => (
              <circle key={r.epoch} r={i ? 3 : 2.4} cx={x(j)} cy={y(r[k])} fill="currentColor">
                <title>
                  Epoch {r.epoch} · {k} {r[k]}
                </title>
              </circle>
            ))}
          </g>
        ))}
        <text x="36" y="145">
          1
        </text>
        <text x="159" y="145" textAnchor="middle">
          Epoch
        </text>
        {rows.length > 1 && (
          <text x="282" y="145" textAnchor="end">
            {rows.length}
          </text>
        )}
      </svg>
    </figure>
  );
}

export function Metrics({ attempt, total }: { attempt: Attempt; total: number }) {
  const rows = attempt.epochs;
  const last = rows.at(-1);
  if (!last) return <p>Waiting for the first completed epoch of attempt {attempt.ordinal}.</p>;
  return (
    <>
      <div className="row">
        <h2>
          Epoch {last.epoch} of {total}
        </h2>
        <span className="tag">Best validation · Epoch {last.best}</span>
      </div>
      <div className="counts">
        <div>
          <strong>{last.loss.toFixed(4)}</strong>
          <small>Train loss</small>
        </div>
        <div>
          <strong>{last.val_loss.toFixed(4)}</strong>
          <small>Validation loss</small>
        </div>
        <div>
          <strong>{pct(last.accuracy)}</strong>
          <small>Train accuracy</small>
        </div>
        <div>
          <strong>{pct(last.val_accuracy)}</strong>
          <small>Validation accuracy</small>
        </div>
      </div>
      <div className="fit-key">
        <span className="training">Training</span>
        <span className="validation">Validation</span>
      </div>
      <div className="fit-curves">
        <Chart rows={rows} accuracy={false} />
        <Chart rows={rows} accuracy />
      </div>
      <details>
        <summary>Epoch history · {rows.length}</summary>
        <div className="fit-table" role="region" aria-label="Epoch history" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {["Epoch", "Train loss", "Val loss", "Train acc.", "Val acc."].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.epoch}>
                  <th scope="row">{r.epoch}</th>
                  <td>{r.loss.toFixed(6)}</td>
                  <td>{r.val_loss.toFixed(6)}</td>
                  <td>{pct(r.accuracy)}</td>
                  <td>{pct(r.val_accuracy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
function Evidence({ run }: { run: Run }) {
  const r = run.result;
  const rows = run.attempts[0]?.epochs;
  const last = rows?.at(-1);
  const best = last ? rows?.[last.best - 1] : null;
  const ids = {
    "Research run": run.job.run_id,
    Schedule: run.schedule,
    Configuration: run.configuration_id,
    "Configuration SHA-256": run.configuration_sha256,
    "Source manifest": run.source,
    "Source streams": run.streams,
    "Prepare job": run.build,
    "Processed dataset": run.processed_id,
    "Feature plan": run.plan,
    "Grouped split": run.split,
    ...(r
      ? {
          "Eligible order": r.order,
          "Processed SHA-256": r.output_sha256,
          "Private model": run.model_id,
          Checkpoint: run.checkpoint_id,
          "Checkpoint SHA-256": r.checkpoint,
          "Weights SHA-256": r.weights,
          Graph: r.graph,
          "Initial weights": r.initial,
          "Training code": r.runtime.code,
          Manifest: run.job.output_id,
        }
      : {}),
  };
  return (
    <section>
      {r && best && run.job.status === "succeeded" && (
        <>
          <h2>Checkpoint registered</h2>
          <p>
            Epoch {best.epoch} · {pct(best.val_accuracy)} validation accuracy ·{" "}
            {(r.training_ms / 1000).toFixed(2)} s training
          </p>
        </>
      )}
      <details>
        <summary>{r ? "Checkpoint and run lineage" : "Run lineage"}</summary>
        {r && (
          <>
            <p>
              Reload verified · Maximum prediction difference {r.reload_error}. Camera use and
              distribution are unapproved.
            </p>{" "}
            <small>
              Python {r.runtime.python} · Keras {r.runtime.keras} · TensorFlow{" "}
              {r.runtime.tensorflow} · NumPy {r.runtime.numpy}
            </small>
          </>
        )}
        <dl>
          {Object.entries(ids).map(([label, id]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <Identifier>{id}</Identifier>
              </dd>
            </div>
          ))}
        </dl>
        <details>
          <summary>Registered streams · {run.stream_ids.length}</summary>
          <ul>
            {run.stream_ids.map((id) => (
              <li key={id}>
                <Identifier>{id}</Identifier>
              </li>
            ))}
          </ul>
        </details>
        <a href={"#jobs/" + run.build}>Inspect Prepare job →</a>
      </details>
      <a href={"#jobs/" + run.job.job_id}>Open Jobs &amp; lineage →</a>
    </section>
  );
}

export function Train({ item, denied }: Props) {
  const base = "#experiments/" + item.experiment_id;
  const path = "experiments/" + item.id;
  const key = "signlab.train." + item.id;
  const [data, set] = useState<Workspace>();
  const [history, read] = useState<History>();
  const [focus, choose] = useState(() => sessionStorage.getItem(key));
  const [ordinal, setOrdinal] = useState(() => selectedOrdinal(item.id));
  const version = (number: number) => {
    setOrdinal(number);
    rememberConfiguration(item.id, number);
  };
  const [busy, lock] = useState(false);
  const [error, fail] = useState(false);
  const [offline, lost] = useState(false);
  const pending = useRef<{ body: string; id: string } | null>(null);
  const seq = useRef(0);
  const load = useCallback(
    async (full = false) => {
      const generation = ++seq.current;
      try {
        const [h, w] = await Promise.all([
          request<History>(path + "/train"),
          full ? request<Workspace>(path + "/model") : undefined,
        ]);
        if (generation !== seq.current) return;
        read(h);
        if (w) set(w);
        lost(false);
      } catch (e) {
        if (generation !== seq.current) return;
        if (e instanceof Unpaired) denied(true);
        else lost(true);
      }
    },
    [path, denied],
  );
  const runs = history?.runs ?? [];
  const running = runs.find((r) => !terminal(r.job));
  const active = !!running;
  const selected =
    runs.find((r) => r.job.job_id === focus) ??
    runs.filter((r) => !terminal(r.job)).at(-1) ??
    runs[0];
  const watched = selected?.job.job_id;
  const cursor = selected?.job.event_seq;
  const update = useCallback(
    (job: Summary) => {
      if (cursor !== undefined && job.job_id === watched && job.event_seq > cursor && terminal(job))
        void load();
    },
    [load, watched, cursor],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void load(true), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (busy || (!active && !offline)) return;
    let stopped = false;
    let timer: number;
    const refresh = async () => {
      await load(offline);
      if (!stopped) timer = window.setTimeout(() => void refresh(), 1800);
    };
    timer = window.setTimeout(() => void refresh(), 1800);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, offline, busy, load]);
  const focusJob = (id: string) => {
    sessionStorage.setItem(key, id);
    choose(id);
  };
  const current = data ? verifiedInput(data) : null;
  const choices =
    data?.history.filter((v) => v.processed_id === current?.binding.processed_id) ?? [];
  const chosen = choices.find((v) => v.ordinal === ordinal) ?? choices[0];
  const disabled = busy || active || offline || !chosen || !current;
  async function submit(seed?: number) {
    if (disabled) return;
    const body = JSON.stringify({
      ordinal: chosen.ordinal,
      configuration_id: chosen.id,
      sha256: chosen.sha256,
      build: current.job,
      seed,
    });
    if (pending.current?.body !== body) pending.current = { body, id: crypto.randomUUID() };
    lock(true);
    fail(false);
    try {
      const result = await request<{ schedule: string }>(path + "/train", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": pending.current.id },
        body,
      });
      const refreshed = await request<History>(path + "/train");
      seq.current++;
      read(refreshed);
      const first = refreshed.runs.filter((r) => r.schedule === result.schedule).at(-1);
      if (first) focusJob(first.job.job_id);
      pending.current = null;
    } catch (e) {
      if (e instanceof Unpaired) denied(true);
      else {
        fail(true);
        await load(true);
      }
    } finally {
      lock(false);
    }
  }
  const attempt = selected?.attempts[0];
  const training = chosen?.options.training;
  const seeds = training?.seeds.join(", ") ?? "";
  const evaluation =
    selected?.model_id && selected.origin === "synthetic"
      ? base + "/evaluate/" + selected.model_id
      : false;
  return (
    <>
      <StageHeading
        item={{ ...item, trained: history ? runs.some((r) => !!r.model_id) : item.trained }}
        index={4}
        next={evaluation}
        lineage={current && <InputLineage binding={current.binding} job={current.job} />}
        beforeNext={
          <button
            className={evaluation ? "start-training" : "start-training primary"}
            disabled={disabled}
            onClick={() => void submit()}
          >
            {busy
              ? "Submitting…"
              : active
                ? "Training active"
                : error
                  ? "Check submission"
                  : "Start training"}
          </button>
        }
      />
      {offline && (
        <p role="alert">
          Connection lost. Showing the last confirmed values while Studio reconnects.
        </p>
      )}
      {error && (
        <p role="alert" className="notice">
          Could not confirm the schedule. Review saved runs, the current model and input integrity
          before retrying.
        </p>
      )}
      {!history || !data ? (
        !offline && !error && <Skeleton stage="train" label="Checking saved model and input…" />
      ) : (
        <>
          <Workflow
            item={{ ...item, trained: history.runs.some((r) => !!r.model_id) }}
            current={4}
            labels={{
              4: running
                ? state(running.job)
                : selected && !selected.model_id
                  ? state(selected.job)
                  : chosen
                    ? "Ready"
                    : "Blocked",
            }}
          />
          <div className="study-grid fit-grid">
            <div>
              <section className="training-setup" aria-labelledby="training-setup-heading">
                <h2 id="training-setup-heading">Training setup</h2>
                {training && chosen ? (
                  <>
                    <label>
                      Saved configuration
                      <span className="architecture-select-control">
                        <select
                          disabled={busy}
                          value={chosen.ordinal}
                          onChange={(e) => {
                            version(Number(e.target.value));
                            fail(false);
                          }}
                        >
                          {choices.map((v) => (
                            <option value={v.ordinal} key={v.ordinal}>
                              {families[v.options.architecture.id][0]} · v{v.ordinal}
                            </option>
                          ))}
                        </select>
                        <Icon name="chevronDown" />
                      </span>
                    </label>
                    <dl
                      className={seeds.length > 10 ? "setup-summary long-seeds" : "setup-summary"}
                    >
                      <div>
                        <dt>Epoch limit</dt>
                        <dd>{training.epochs}</dd>
                      </div>
                      <div className="setup-seeds">
                        <dt>{training.seeds.length === 1 ? "Seed" : "Seeds"}</dt>
                        <dd>{seeds}</dd>
                      </div>
                      <div>
                        <dt>{training.seeds.length === 1 ? "Run" : "Runs"}</dt>
                        <dd>{training.seeds.length}</dd>
                      </div>
                    </dl>
                    <TrainingDetails training={training}>Training settings</TrainingDetails>
                  </>
                ) : current ? (
                  <p>
                    Save a configuration for this dataset in <a href={base + "/model"}>Model</a>{" "}
                    before training.
                  </p>
                ) : (
                  <p>Training requires a compatible prepared dataset.</p>
                )}
              </section>
              {selected ? (
                <>
                  <section className="fit-report">
                    <div className="row">
                      <h2>{runName(selected)}</h2>
                      <span className="pill" data-status={state(selected.job)}>
                        {state(selected.job)}
                      </span>
                    </div>
                    <p>
                      Version {selected.ordinal} ·{" "}
                      {attempt ? "Attempt " + attempt.ordinal : "Queued"} ·{" "}
                      {selected.origin === "synthetic" ? "Generated fixture" : "Development split"}
                    </p>
                    {attempt ? (
                      <Metrics attempt={attempt} total={selected.total} />
                    ) : (
                      <p>Waiting for the training worker.</p>
                    )}
                    {selected.attempts.slice(1).map((a) => (
                      <details key={a.id}>
                        <summary>
                          Attempt {a.ordinal} · {a.outcome}
                        </summary>
                        <Metrics attempt={a} total={selected.total} />
                      </details>
                    ))}
                    {selected.job.status === "failed" && (
                      <p role="alert">
                        Training stopped. Check the registered features and worker before starting a
                        new run. Earlier checkpoints remain available.{" "}
                        <a href={"#jobs/" + selected.build}>Inspect the Prepare job →</a>
                      </p>
                    )}
                    {selected.job.status === "cancelled" && (
                      <p>Cancelled. No checkpoint was registered for this run.</p>
                    )}
                    {terminal(selected.job) && selected.ordinal === chosen?.ordinal && (
                      <button disabled={disabled} onClick={() => void submit(selected.seed)}>
                        Repeat seed {selected.seed}
                      </button>
                    )}
                  </section>
                  <Evidence run={selected} />
                  {!terminal(selected.job) && (
                    <Selected
                      key={selected.job.job_id}
                      id={selected.job.job_id}
                      denied={denied}
                      update={update}
                    />
                  )}
                </>
              ) : (
                <section className="next-step">
                  <span className="job-eyebrow">Learning curves</span>
                  <h2>Waiting for a run</h2>
                  <p>
                    Training and validation metrics appear after each completed epoch. The first
                    highest validation accuracy selects the checkpoint.
                  </p>
                </section>
              )}
            </div>
            <div>
              <TrainingData
                data={data}
                item={item}
                dataset={history.dataset?.name}
                current={current}
              >
                <small className="training-note">
                  {history.dataset?.origin === "synthetic"
                    ? "Synthetic data · Scores do not measure real sign recognition."
                    : "Development data · Validation during training is separate from independent evaluation."}
                </small>
              </TrainingData>
              <section>
                <div className="row">
                  <h2>Recent runs · {runs.length}</h2>
                  <button disabled={busy} onClick={() => void load(true)}>
                    Refresh
                  </button>
                </div>
                {!runs.length && <p>Each seed creates a run. A retry keeps the same run ID.</p>}
                {runs.map((run) => (
                  <button
                    className="fit-row"
                    key={run.job.job_id}
                    aria-pressed={selected === run}
                    onClick={() => focusJob(run.job.job_id)}
                  >
                    <strong>{runName(run)}</strong>
                    <small>
                      v{run.ordinal} · {short(run.job.run_id ?? "")} · {state(run.job)}
                    </small>
                  </button>
                ))}
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}
