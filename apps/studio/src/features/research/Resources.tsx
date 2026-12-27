import { Skeleton } from "../../app/Skeleton";
import { BrowserList, Identifier } from "../../app/Controls";
import { StageHeading, Workflow } from "./Workflow";
import { useEffect, useState } from "react";
import { request, Unpaired } from "../../api/monitor";
import { families } from "./models";
import { type Evaluation, type Entry, Results } from "./Evaluate";
import type { Study } from "./records";
import type { History } from "./Train";
import { comparable } from "./comparable";
import { routeFor } from "./progress";

type ModelRecord = { study: Study; run: History["runs"][number]; dataset?: string };
type Collection = { models: ModelRecord[]; reports: Entry[] };
type Props = {
  route: string;
  items: Study[];
  current: Study[];
  item?: Study;
  denied: (missing: boolean) => void;
};

export function Resources({ route, item, items, current, denied }: Props) {
  const library = route === "#library";
  const [data, set] = useState<Collection>();
  const [error, fail] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const models: ModelRecord[] = [];
      const reports = new Map<string, Entry>();
      // Only query saved revisions with published results. Limit concurrent history requests.
      const queue = (item ? [item] : items).filter((s) => (library ? s.trained : s.evaluated));
      async function read() {
        while (!signal.aborted) {
          const study = queue.shift();
          if (!study) return;
          const path = "experiments/" + study.id;
          if (library) {
            const history = await request<History>(path + "/train", {
              signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
            });
            for (const run of history.runs) {
              if (run.model_id && run.checkpoint_id && run.result && run.job.status === "succeeded")
                models.push({ study, run, dataset: history.dataset?.name });
            }
          } else {
            const evaluation = await request<Evaluation>(path + "/evaluate", {
              signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
            });
            for (const e of evaluation.entries)
              if (
                e.selection.revision === study.id &&
                e.evaluation_id &&
                e.report &&
                e.job.status === "succeeded"
              )
                reports.set(e.evaluation_id, e);
          }
        }
      }
      await Promise.all([read(), read()]);
      if (!signal.aborted)
        set({
          models: models.sort(
            (a, b) => a.study.name.localeCompare(b.study.name) || b.run.ordinal - a.run.ordinal,
          ),
          reports: [...reports.values()].sort(
            (a, b) => a.experiment.localeCompare(b.experiment) || a.seed - b.seed,
          ),
        });
    }
    void load().catch((e) => {
      if (signal.aborted) return;
      controller.abort();
      if (e instanceof Unpaired) denied(false);
      else fail(true);
    });
    return () => controller.abort();
  }, [library, items, item, denied, version]);
  return (
    <>
      {item && <StageHeading index={6} item={item} />}
      {item && <Workflow item={item} current={6} />}
      {error ? (
        <div role="alert" className="box">
          Could not load saved results.{" "}
          <button
            className="btn"
            onClick={() => {
              fail(false);
              retry((v) => v + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : !data ? (
        <Skeleton
          layout={library ? "catalog" : item ? "panel" : "list"}
          label="Checking registered outputs…"
        />
      ) : library ? (
        <Registry models={data.models} current={current} />
      ) : item ? (
        <Registration item={item} reports={data.reports} />
      ) : (
        <Compare reports={data.reports} />
      )}
    </>
  );
}

function Registry({ models, current }: { models: ModelRecord[]; current: Study[] }) {
  if (!models.length)
    return (
      <div className="box stack">
        <h2>No registered models yet</h2>
        <p>Successful training runs register a verified private checkpoint automatically.</p>
        <a href="#experiments">Open experiments →</a>
      </div>
    );
  return (
    <BrowserList
      label="models"
      initial={new URLSearchParams(location.hash.split("?")[1]).get("model") ?? undefined}
      rows={models.map(({ study, run, dataset }) => ({
        key: run.model_id!,
        title: study.name,
        subtitle: families[run.architecture][0] + " · Seed " + run.seed,
        meta:
          "Configuration " +
          run.ordinal +
          " · " +
          (dataset ?? "Private dataset") +
          " · " +
          run.model_id?.slice(0, 8),
        detail: () => (
          <>
            <div>
              <h2>
                {families[run.architecture][0]} · Seed {run.seed}
              </h2>
              <p>
                {study.name} · {dataset}
              </p>
            </div>
            <div className="lines">
              <p>
                Parameters <strong>{run.result?.parameters.toLocaleString()}</strong>
              </p>
              <p>
                Origin <strong>{run.origin === "synthetic" ? "Generated" : "Development"}</strong>
              </p>
            </div>
            <details>
              <summary>Checkpoint &amp; lineage</summary>
              Model <Identifier>{run.model_id}</Identifier>
              Checkpoint <Identifier>{run.checkpoint_id}</Identifier>
              Checkpoint SHA-256 <Identifier>{run.result?.checkpoint}</Identifier>
              Revision {study.revision} <Identifier>{study.id}</Identifier>
              Configuration <Identifier>{run.configuration_id}</Identifier>
              Processed version <Identifier>{run.processed_id}</Identifier>
              Feature plan <Identifier>{run.plan}</Identifier>
            </details>
            <div className="vrow push">
              {current.some((item) => item.id === study.id) ? (
                <a className="btn primary" href={routeFor(study, 5) + "/" + run.model_id}>
                  Review evaluation
                </a>
              ) : (
                <a
                  className="btn primary"
                  href={"#experiments/" + study.experiment_id + "/history"}
                >
                  Revision history
                </a>
              )}
              <a className="btn" href={"#jobs/" + run.job.job_id}>
                View lineage
              </a>
              {current.some((item) => item.id === study.id) && (
                <a href={routeFor(study, 3)}>Configuration</a>
              )}
            </div>
          </>
        ),
      }))}
    />
  );
}

function Registration({ item, reports }: { item: Study; reports: Entry[] }) {
  return (
    <div className="registration">
      <div className="stack">
        {!reports.length && (
          <div className="box">
            No registered report for this revision.{" "}
            <a href={routeFor(item, 5)}>Review evaluation</a>
          </div>
        )}
        {reports.map((e) => (
          <div className="box stack" key={e.evaluation_id}>
            <div className="between">
              <h2>
                {families[e.architecture][0]} · Seed {e.seed}
              </h2>
              <span className="pill good">Registered</span>
            </div>
            <p>Generated independent protocol · Infrastructure verification only.</p>
            <div className="counts">
              {e.report &&
                Object.entries({
                  Accuracy: e.report.metrics.accuracy,
                  "Macro F1": e.report.metrics.macro.f1,
                }).map(([k, v]) => (
                  <div key={k}>
                    <strong>{(100 * v).toFixed(1)}%</strong>
                    <small>{k}</small>
                  </div>
                ))}
            </div>
            <details>
              <summary>Registered identities</summary>
              {Object.entries({
                Model: e.selection.model_id,
                Checkpoint: e.selection.checkpoint_id,
                Report: e.evaluation_id,
              }).map(([label, id]) => (
                <div key={label}>
                  <Identifier value={id ?? undefined}>
                    {label} · {id}
                  </Identifier>
                </div>
              ))}
            </details>
            <div className="vrow">
              <a className="btn primary" href={"#library?model=" + e.selection.model_id}>
                Model registry
              </a>
              <a className="btn" href="#compare">
                Compare reports
              </a>
              <a href={"#jobs/" + e.job.job_id}>Evaluation job</a>
            </div>
            <details>
              <summary>Independent results</summary>
              <Results entry={e} entries={reports} />
            </details>
          </div>
        ))}
      </div>
    </div>
  );
}
function Compare({ reports }: { reports: Entry[] }) {
  const [selection, select] = useState<Entry[]>([]);
  const reference = selection[0];
  return (
    <>
      <div className="box space stack">
        <div className="between">
          <h2>Choose experiments</h2>
          <span className="pill info">{selection.length} / 3 selected</span>
        </div>
        {!reports.length ? (
          <p>
            There are no registered independent reports to compare.{" "}
            <a href="#experiments">Open experiments</a>
          </p>
        ) : (
          <div className="compicks">
            {reports.map((r) => {
              const on = selection.includes(r);
              const mismatch = reference && !on && !comparable(reference, r);
              return (
                <label className="choice" key={r.evaluation_id}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!!mismatch || (!on && selection.length >= 3)}
                    onChange={() =>
                      select(on ? selection.filter((v) => v !== r) : [...selection, r])
                    }
                  />
                  <span>
                    <strong>{r.experiment}</strong>
                    <small>
                      {families[r.architecture][0]} · Seed {r.seed} · {r.evaluation_id?.slice(0, 8)}
                    </small>
                    {mismatch && <small>Incompatible protocol, split, tensor or scorer</small>}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>
      {reference && (
        <div className="box space stack">
          <h2>Independent reports</h2>
          <p>
            Generated inputs · Infrastructure verification only. Training validation and camera
            sessions are separate.
          </p>
          <div
            className="scroll"
            role="region"
            aria-label="Selected independent reports"
            tabIndex={0}
          >
            <table className="compareRows">
              <caption>Same frozen protocol · {reference.selection.protocol.slice(0, 10)}</caption>
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  {selection.map((e) => (
                    <th key={e.evaluation_id} scope="col">
                      {e.experiment} · Seed {e.seed}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["accuracy", "precision", "recall", "f1", "median_ms"] as const).map((k) => (
                  <tr key={k}>
                    <th scope="row">
                      {k === "median_ms"
                        ? "Median inference"
                        : k === "accuracy"
                          ? "Accuracy"
                          : "Macro " + k}
                    </th>
                    {selection.map((e) => {
                      const m = e.report?.metrics;
                      return (
                        <td key={e.evaluation_id}>
                          {m && k !== "median_ms" && (
                            <meter
                              aria-label={k}
                              min={0}
                              max={1}
                              value={k === "accuracy" ? m.accuracy : m.macro[k]}
                            />
                          )}
                          {m
                            ? k === "median_ms"
                              ? m.median_ms.toFixed(2) + " ms"
                              : ((k === "accuracy" ? m.accuracy : m.macro[k]) * 100).toFixed(1) +
                                "%"
                            : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selection.map((e) => (
            <details key={e.evaluation_id}>
              <summary>
                {e.experiment} · Report {e.evaluation_id?.slice(0, 8)}
              </summary>
              <Results entry={e} entries={reports} />
            </details>
          ))}
        </div>
      )}
    </>
  );
}
