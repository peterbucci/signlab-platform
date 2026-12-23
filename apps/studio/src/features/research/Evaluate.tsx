import { useState, useCallback, useEffect, useRef } from "react";
import { request, Unpaired, terminal, state, type Summary } from "../../api/monitor";
import { Selected } from "../jobs/Monitor";
import { Counts } from "../comparison/Counts";
import { steps, type Study } from "./records";
import { families, type Family } from "./models";
import type { History } from "./Train";
import "./train.css";
import "./evaluate.css";

interface Protocol {
  cohort: string;
  dataset: string;
  protocol: string;
  plan: string;
  labels: string[];
}
interface Selection extends Protocol {
  model_id: string;
  checkpoint: string;
  run: string;
  split: string;
  configuration: string;
  checkpoint_id: string;
  revision: string;
}
interface Measures {
  precision: number;
  recall: number;
  f1: number;
}
interface Metrics {
  accuracy: number;
  macro: Measures;
  per_class: (Measures & { support: number })[];
  confusion: number[][];
  median_ms: number;
  p95_ms: number;
  missing: number;
  excluded: number;
  failed: number;
}
interface Entry {
  job: Summary;
  experiment: string;
  selection: Selection;
  version_id: string;
  seed: number;
  architecture: Family;
  evaluation_id: string | null;
  report: {
    metrics: Metrics;
    tensor: string;
    scorer: string;
    attempt_id: string;
    runtime: { tensorflow: string; code: string };
  } | null;
}
export interface Evaluation {
  protocols: Protocol[];
  entries: Entry[];
}
const pct = (v: number) => (v * 100).toFixed(1) + "%";
const short = (v: string) => v.slice(0, 8);
const label = (e: Entry) =>
  e.experiment +
  " · " +
  families[e.architecture][0] +
  " · Seed " +
  e.seed +
  " · " +
  short(e.job.job_id);

function download(entry: Entry) {
  const { cohort, labels, protocol, plan } = entry.selection;
  const aggregate = {
    format: "generated-aggregate/1",
    purpose: "Generated infrastructure verification only",
    architecture: entry.architecture,
    seed: entry.seed,
    cohort,
    labels,
    protocol,
    plan,
    timing: "Warmed single-clip CPU forward pass through output readback, milliseconds",
    metrics: entry.report?.metrics,
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(aggregate, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "signlab-generated-aggregate.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Overview({ entry }: { entry: Entry }) {
  const m = entry.report?.metrics;
  if (!m) return null;
  return (
    <tr>
      <th scope="row">{label(entry)}</th>
      <td>{pct(m.accuracy)}</td>
      <td>{pct(m.macro.precision)}</td>
      <td>{pct(m.macro.recall)}</td>
      <td>{pct(m.macro.f1)}</td>
      <td>{m.median_ms.toFixed(2)} ms</td>
    </tr>
  );
}

function Results({ entry, entries }: { entry: Entry; entries: Entry[] }) {
  const [mode, display] = useState<"counts" | "rows" | "columns">("counts");
  const [compare, choose] = useState("");
  const report = entry.report;
  const s = entry.selection;
  if (!report) return null;
  const m = report.metrics;
  const matches = entries.filter(
    (e) =>
      e.report &&
      e.evaluation_id !== entry.evaluation_id &&
      e.selection.protocol === s.protocol &&
      e.selection.split === s.split &&
      e.report.tensor === report.tensor &&
      e.report.scorer === report.scorer,
  );
  const peer = matches.find((e) => e.evaluation_id === compare);
  return (
    <section className="configure score-results">
      <div className="row">
        <div>
          <span className="job-eyebrow">07 · Registered privately</span>
          <h2>Independent report</h2>
        </div>
        <button onClick={() => download(entry)}>Export generated aggregates</button>
      </div>
      <p>
        {label(entry)} · {s.cohort} · 20 scored · {m.missing} missing · {m.excluded} excluded ·{" "}
        {m.failed} failed
      </p>
      <div className="score-strip">
        {[
          ["Accuracy", pct(m.accuracy)],
          ["Macro precision", pct(m.macro.precision)],
          ["Macro recall", pct(m.macro.recall)],
          ["Macro F1", pct(m.macro.f1)],
        ].map(([name, val]) => (
          <div key={name}>
            {name}
            <strong>{val}</strong>
          </div>
        ))}
      </div>
      <div className="score-pair">
        <div>
          <h3>By class</h3>
          <div className="fit-table">
            <table>
              <thead>
                <tr>
                  <th>Sign</th>
                  <th>Support</th>
                  <th>Precision</th>
                  <th>Recall</th>
                  <th>F1</th>
                </tr>
              </thead>
              <tbody>
                {m.per_class.map((row, i) => (
                  <tr key={s.labels[i]}>
                    <th scope="row">{s.labels[i]}</th>
                    <td>{row.support}</td>
                    <td>{pct(row.precision)}</td>
                    <td>{pct(row.recall)}</td>
                    <td>{pct(row.f1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <small>
            Classes weigh equally in macro scores. No predictions for a class gives it zero
            precision.
          </small>
        </div>
        <div>
          <div className="row">
            <h3>Confusion matrix</h3>
            <select
              aria-label="Matrix units"
              value={mode}
              onChange={(e) => display(e.target.value as typeof mode)}
            >
              <option value="counts">Counts</option>
              <option value="rows">By true class</option>
              <option value="columns">By prediction</option>
            </select>
          </div>
          <div className="fit-table">
            <Counts signs={s.labels} matrix={m.confusion} mode={mode} caption="Predicted class →" />
          </div>
        </div>
      </div>
      <p>
        <strong>
          CPU inference · {m.median_ms.toFixed(2)} ms median · {m.p95_ms.toFixed(2)} ms p95
        </strong>
        <br />
        One clip at a time, from model call through output readback. Excludes loading,
        preprocessing, one warm-up and queue time.
      </p>
      <h3>Compare saved reports</h3>
      {matches.length ? (
        <>
          <label>
            Matching protocol, split, scorer and tensors
            <select value={compare} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose a report</option>
              {matches.map((e) => (
                <option key={e.evaluation_id} value={e.evaluation_id ?? ""}>
                  {label(e)}
                </option>
              ))}
            </select>
          </label>
          {peer && (
            <div className="fit-table">
              <table>
                <caption>Saved results · No new inference</caption>
                <thead>
                  <tr>
                    <th>Experiment</th>
                    <th>Accuracy</th>
                    <th>Precision</th>
                    <th>Recall</th>
                    <th>F1</th>
                    <th>Median</th>
                  </tr>
                </thead>
                <tbody>
                  <Overview entry={entry} />
                  <Overview entry={peer} />
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <p>Evaluate another run with the same protocol and training split to compare it here.</p>
      )}
      <details>
        <summary>Report and checkpoint lineage</summary>
        {Object.entries({
          Report: entry.evaluation_id,
          "Report SHA-256": entry.job.output_id,
          Revision: s.revision,
          Run: s.run,
          Configuration: s.configuration,
          "Training split": s.split,
          Model: s.model_id,
          Checkpoint: s.checkpoint_id,
          "Checkpoint SHA-256": s.checkpoint,
          "Feature plan": s.plan,
          "Dataset version": entry.version_id,
          Dataset: s.dataset,
          Protocol: s.protocol,
          "Tensor SHA-256": report.tensor,
          Attempt: report.attempt_id,
          Scorer: report.scorer,
          TensorFlow: report.runtime.tensorflow,
        }).map(([name, id]) => (
          <p key={name}>
            {name} · <code>{id}</code>
          </p>
        ))}
        <a href={"#jobs/" + entry.job.job_id}>Evaluation job and events →</a>
      </details>
      <small>
        Private registration preserves this report. Camera use and model distribution remain
        unapproved.
      </small>
    </section>
  );
}

export function Evaluate({
  item,
  selected,
  denied,
}: {
  item: Study;
  selected: string | undefined;
  denied: (v: boolean) => void;
}) {
  const base = "#experiments/" + item.experiment_id;
  const path = "experiments/" + item.id;
  const [data, set] = useState<{ history: History; catalog: Evaluation }>();
  const [model, pick] = useState(selected);
  const [cohort, select] = useState("");
  const [watch, open] = useState("");
  const [busy, lock] = useState(false);
  const [offline, lost] = useState(false);
  const [error, fail] = useState(false);
  const [consent, confirm] = useState(false);
  const pending = useRef<{ raw: string; key: string } | null>(null);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const n = ++sequence.current;
    try {
      const [history, catalog] = await Promise.all([
        request<History>(path + "/train"),
        request<Evaluation>(path + "/evaluate"),
      ]);
      if (n === sequence.current) {
        set({ history, catalog });
        lost(false);
      }
    } catch (e) {
      if (e instanceof Unpaired) denied(false);
      else lost(true);
    }
  }, [path, denied]);
  const own = data?.catalog.entries.filter((e) => e.selection.revision === item.id) ?? [];
  const active = own.find((e) => !terminal(e.job));
  const current = own.find((e) => e.job.job_id === watch) ?? active ?? own[0];
  const available =
    data?.history.runs.filter((r) => r.origin === "synthetic" && r.model_id && r.result) ?? [];
  const run =
    available.find((r) => r.model_id === (model ?? current?.selection.model_id)) ??
    (!model ? available[0] : undefined);
  const rule =
    data?.catalog.protocols.find((p) => p.cohort === (cohort || current?.selection.cohort)) ??
    data?.catalog.protocols[0];
  const refresh = useCallback(
    (job: Summary) => {
      if (terminal(job)) void load();
    },
    [load],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (!offline && !active?.job.job_id) return;
    const timer = setInterval(() => void load(), offline ? 2500 : 3000);
    return () => clearInterval(timer);
  }, [load, offline, active?.job.job_id]);
  const start = async () => {
    if (!run?.result || !rule || !consent || busy || active) return;
    lock(true);
    fail(false);
    const raw = JSON.stringify({
      ...rule,
      model_id: run.model_id,
      checkpoint: run.result.checkpoint,
      purpose: "independent-generated",
    });
    if (pending.current?.raw !== raw) pending.current = { raw, key: crypto.randomUUID() };
    try {
      const response = await request<Summary>(path + "/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": pending.current.key },
        body: raw,
      });
      pending.current = null;
      open(response.job_id);
      confirm(false);
    } catch (e) {
      if (e instanceof Unpaired) denied(false);
      else fail(true);
    } finally {
      await load();
      lock(false);
    }
  };
  return (
    <>
      <div className="row study-title">
        <a href={base + "/train"}>← Train</a>
        <a href={base}>Experiment overview</a>
      </div>
      <span className="job-eyebrow">
        {item.name} · Revision {item.revision}
      </span>
      <h1>Evaluate checkpoint</h1>
      {offline && <p role="alert">Connection lost. Reconnecting to saved reports…</p>}
      {error && (
        <p role="alert">
          Could not confirm this request. Check checkpoint integrity, permissions and saved jobs
          before retrying.
        </p>
      )}
      {data && (
        <>
          <ol className="milestones" aria-label="Experiment stages">
            {steps.map((step, i) => (
              <li
                key={step}
                className={current?.report || (i < 5 && run) ? "done" : i === 5 ? "current" : ""}
              >
                <span>0{i + 1}</span>
                <strong>{step}</strong>
                <small>
                  {i < 5
                    ? run
                      ? "Verified"
                      : "Review"
                    : i === 5
                      ? current
                        ? state(current.job)
                        : run
                          ? "Ready"
                          : "Blocked"
                      : current?.report
                        ? "Private"
                        : "After report"}
                </small>
              </li>
            ))}
          </ol>
          <p className="fit-disclosure">
            <strong>Generated groups only · Infrastructure verification.</strong> This measures
            performance on unseen generated recordings. Training validation, real-world recognition
            and live camera sessions are separate. The sealed test is unavailable.
          </p>
          <div className="study-grid fit-grid">
            <div>
              <section className="configure score-control">
                <span className="job-eyebrow">06 · Independent evaluation</span>
                {available.length ? (
                  <>
                    <label>
                      Registered checkpoint
                      <select
                        disabled={busy}
                        value={run?.model_id ?? ""}
                        onChange={(e) => {
                          pick(e.target.value);
                          confirm(false);
                        }}
                      >
                        {!run && <option value="">Choose a checkpoint</option>}
                        {available.map((r) => (
                          <option key={r.model_id} value={r.model_id ?? ""}>
                            {families[r.architecture][0]} · Seed {r.seed} ·{" "}
                            {short(r.result!.checkpoint)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {run?.result && rule && (
                      <>
                        <small>
                          {data.history.dataset?.name} · Configuration {run.ordinal} · Corrected v2
                          · 30 × 126
                          <br />
                          Run <code>{short(run.job.run_id ?? "")}</code> ·{" "}
                          <a href={"#jobs/" + run.job.job_id}>Training lineage →</a>
                        </small>
                        <label>
                          Independent dataset
                          <select
                            disabled={busy}
                            value={rule.cohort}
                            onChange={(e) => {
                              select(e.target.value);
                              confirm(false);
                            }}
                          >
                            {data.catalog.protocols.map((p) => (
                              <option key={p.cohort} value={p.cohort}>
                                {p.cohort} · 4 unseen groups
                              </option>
                            ))}
                          </select>
                        </label>
                        <p>
                          20 recordings · 4 per class
                          <br />
                          {rule.labels.join(" · ")}
                        </p>
                        <details>
                          <summary>Review frozen inputs</summary>
                          <p>
                            All recordings required. First maximum wins. The worker checks signer,
                            session, recording and tensor overlap before scoring.
                          </p>
                          {Object.entries({
                            Checkpoint: run.result.checkpoint,
                            Processed: run.processed_id,
                            "Training split": run.split,
                            "Feature plan": rule.plan,
                            Dataset: rule.dataset,
                            Protocol: rule.protocol,
                          }).map(([name, v]) => (
                            <p key={name}>
                              {name} · <code>{v}</code>
                            </p>
                          ))}
                        </details>
                        <label className="approve-score">
                          <input
                            type="checkbox"
                            checked={consent}
                            disabled={busy || !!active}
                            onChange={(e) => confirm(e.target.checked)}
                          />
                          Approve this generated independent protocol
                        </label>
                        <button
                          className="primary"
                          disabled={!!active || busy || offline || !consent}
                          onClick={() => void start()}
                        >
                          Freeze and evaluate
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <p>
                    Train a generated-data checkpoint before evaluation.{" "}
                    <a href={base + "/train"}>Open Train →</a>
                  </p>
                )}
              </section>
            </div>
            <div>
              <section className="configure">
                <div className="row">
                  <h2>Saved jobs · {own.length}</h2>
                  <button onClick={() => void load()}>Refresh</button>
                </div>
                {!own.length && (
                  <p>
                    Choose a checkpoint and freeze the protocol. Successful reports register here
                    automatically.
                  </p>
                )}
                {own.map((e) => (
                  <button
                    className="fit-row"
                    aria-pressed={current === e}
                    key={e.job.job_id}
                    onClick={() => {
                      open(e.job.job_id);
                      pick(e.selection.model_id);
                      select(e.selection.cohort);
                      confirm(false);
                    }}
                  >
                    {state(e.job)} · {e.selection.cohort} · {label(e)}
                  </button>
                ))}
                {current && (
                  <p>
                    <a href={"#jobs/" + current.job.job_id}>Jobs &amp; lineage →</a>
                  </p>
                )}
                {current && ["failed", "cancelled"].includes(current.job.status) && (
                  <p>
                    No report published for this attempt. Review the inputs and approve a new
                    evaluation to retry.
                  </p>
                )}
              </section>
              {current && !current.report && (
                <Selected
                  key={current.job.job_id}
                  id={current.job.job_id}
                  denied={denied}
                  update={refresh}
                />
              )}
            </div>
          </div>
          {current?.report && (
            <Results key={current.evaluation_id} entry={current} entries={data.catalog.entries} />
          )}
        </>
      )}
    </>
  );
}
