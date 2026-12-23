import { useState, useCallback, useEffect, useRef } from "react";
import { request, state, terminal, Unpaired, type Summary } from "../../api/monitor";
import { Selected } from "../jobs/Monitor";
import { Editor } from "../plans/Editor";
import { Output } from "../plans/Output";
import {
  describe,
  digest,
  binding,
  baseline,
  presets,
  problem,
  type FeaturePlan,
  type Preview,
} from "../plans/contract";
import { read } from "../plans/history";
import { verifyPreview } from "../plans/preview";
import { steps, type Source, type Study, type Batch } from "./records";

interface Entry {
  job: Summary;
  parent: string | null;
  digest: string;
  sample: number;
  recipe: FeaturePlan;
  processed_id: string | null;
  inherited: boolean;
  available: boolean | null;
  summary: {
    pins: {
      eligible: number[];
      train: number;
      validation: number;
      split: string;
      code: string;
      order: string;
      adapter: string;
    };
    preview: Preview | null;
    output: { version: string; sha256: string; size: number; cache_hit: boolean } | null;
  } | null;
}

type Denied = (missing: boolean) => void;

export function Prepare({
  item,
  source,
  denied,
}: {
  item: Study;
  source: Source | undefined;
  denied: Denied;
}) {
  const batch = source?.batches.find((b) => b.job === (item.reuse_job ?? item.job?.id));
  const [history, setHistory] = useState<Entry[]>();
  const [error, setError] = useState(false);
  const path = "experiments/" + item.id + "/prepare";
  const seq = useRef(0);
  const load = useCallback(async () => {
    const index = ++seq.current;
    try {
      const entries = await request<Entry[]>(path);
      for (const entry of entries) {
        if (digest(entry.recipe) !== entry.digest) throw Error();
        if (entry.summary?.preview) verifyPreview(entry.recipe, entry.summary.preview);
      }
      if (index === seq.current) {
        setHistory(entries);
        setError(false);
      }
    } catch (e) {
      if (e instanceof Unpaired) denied(false);
      else setError(true);
    }
  }, [denied, path]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => void load(), 3000);
      return () => clearTimeout(timer);
    }
  }, [error, load]);
  return (
    <>
      <a href={"#experiments/" + item.experiment_id}>← Dataset and extraction</a>
      <div className="row study-title">
        <div>
          <h1>{item.name}</h1>
          <small>
            Revision {item.revision} · {source?.dataset} · {source?.id?.slice(0, 8)}
          </small>
        </div>
        {batch && <a href={"#jobs/" + batch.job}>Extraction lineage ↗</a>}
      </div>
      {error && <p role="alert">Could not confirm the latest results. Reconnecting…</p>}
      {!batch || !source ? (
        <section>Register extraction outputs before preparing features.</section>
      ) : history ? (
        <Panel {...{ item, source, batch, history, load, denied, path }} />
      ) : (
        <p role="status">Checking saved plans…</p>
      )}
    </>
  );
}

function localPlans() {
  try {
    return read().filter((p) => !p.archived);
  } catch {
    return [];
  }
}

function Panel({
  source,
  batch,
  item,
  history,
  load,
  denied,
  path,
}: {
  source: Source;
  batch: Batch;
  item: Study;
  history: Entry[];
  load: () => Promise<void>;
  denied: Denied;
  path: string;
}) {
  const latest = history[0];
  const [plan, edit] = useState<FeaturePlan>(latest?.recipe ?? baseline);
  const [sample, select] = useState(latest?.sample ?? 0);
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState(false);
  const [live, setLive] = useState<Summary>();
  const [local] = useState(localPlans);
  const key = useRef<{ body: string; key: string } | null>(null);
  const current = live && latest?.job.job_id === live.job_id ? live : latest?.job;
  const update = useCallback(
    (job: Summary) => {
      setLive(job);
      if (terminal(job) && job.status !== latest?.job.status) void load();
    },
    [latest?.job.status, load],
  );
  const active = latest && !terminal(latest.job);
  const hash = digest(plan);
  const first = history.find((r) => r.job.handler === "preview");
  const approved =
    first?.digest === hash && first.sample === sample && first.summary?.preview ? first : undefined;
  const prior = history.find((r) => r.processed_id);
  const result = prior?.available && prior.parent === approved?.job.job_id ? prior : undefined;
  const view = approved?.summary?.preview ?? null;
  const samples = batch.units.filter((u) => u.stream === "hands");
  const issue = problem(plan);
  const needs = issue ? [] : describe(plan).streams;
  const relevant = batch.units.filter((u) => needs.includes(u.stream));
  const empty = relevant.some((u) => !u.detected);
  const blocked =
    issue ||
    (needs.some((k) => !item.streams.some((s) => s === k))
      ? "This plan requires " + needs.join(" and ") + ". Select those streams in Extract."
      : null) ||
    (empty ? "No usable detections in a required stream. Review extraction coverage." : null) ||
    (!source.train
      ? "This version permits extraction only. Register a reviewed development version with explicit training permission and grouped membership."
      : null) ||
    (source.route === "raw" && !binding(plan).startsWith("Desktop")
      ? "Raw single-hand data has no timestamps or handedness. Choose an exact desktop preset."
      : null) ||
    ((samples.find((s) => s.ordinal === sample)?.detected ?? 0) < 10
      ? "Select a clip with at least ten hand observations."
      : null);
  const failed = current?.status === "failed" || current?.status === "cancelled";
  const options = [
    ...presets,
    ...local,
    ...history
      .filter((r) => r.job.handler === "preview")
      .map((r) => ({ name: "Saved " + r.digest.slice(0, 8), plan: r.recipe })),
  ];
  const choices = options.filter(
    (p, i) => options.findIndex((q) => digest(p.plan) === digest(q.plan)) === i,
  );
  async function submit(action: "preview" | "build") {
    if (busy || active || blocked || (!approved && action === "build")) return;
    setBusy(true);
    fail(false);
    const body = JSON.stringify({
      action,
      sample,
      plan,
      batch: batch.job,
      preview: action === "preview" ? null : approved?.job.job_id,
    });
    if (key.current?.body !== body) key.current = { body, key: crypto.randomUUID() };
    try {
      await request(path, {
        method: "POST",
        headers: { "Idempotency-Key": key.current.key, "Content-Type": "application/json" },
        body,
      });
      await load();
      key.current = null;
    } catch (e) {
      if (e instanceof Unpaired) denied(false);
      else {
        fail(true);
        await load();
      }
    } finally {
      setBusy(false);
    }
  }
  const excluded =
    approved?.summary &&
    samples.filter((u) => !approved.summary?.pins.eligible.includes(u.ordinal));
  const changed = latest && (latest.digest !== hash || latest.sample !== sample);
  return (
    <>
      <ol className="milestones" aria-label="Experiment stages">
        {steps.map((step, i) => (
          <li
            key={step}
            className={i < 2 || (i === 2 && result) ? "done" : i === 2 ? "current" : ""}
          >
            <span>0{i + 1}</span>
            <strong>{step}</strong>
            <small>
              {i === 0
                ? "Selected"
                : i === 1
                  ? "Registered"
                  : i === 2
                    ? changed
                      ? "Unsaved"
                      : active && current
                        ? state(current)
                        : result
                          ? "Prepared"
                          : blocked
                            ? "Blocked"
                            : failed
                              ? "Retry"
                              : approved
                                ? "Previewed"
                                : "Configure"
                    : i === 3
                      ? result
                        ? "Review"
                        : "Blocked"
                      : i === 4
                        ? "Needs model"
                        : i === 5
                          ? "Needs model"
                          : "After report"}
            </small>
          </li>
        ))}
      </ol>
      <div className="study-grid prepare-grid">
        <div>
          <section>
            <span className="job-eyebrow">03 · Prepare</span>
            <h2>Feature plan</h2>
            <label>
              Ordered plan
              <select
                disabled={busy || !!active}
                value={choices.some((p) => digest(p.plan) === hash) ? hash : ""}
                onChange={(e) => {
                  const picked = choices.find((p) => digest(p.plan) === e.target.value);
                  if (picked) edit(picked.plan);
                }}
              >
                <option disabled value="">
                  Custom draft
                </option>
                {choices.map((p) => (
                  <option key={digest(p.plan)} value={digest(p.plan)}>
                    {p.name}
                    {p.name === "A"
                      ? " · Corrected desktop v2"
                      : p.name === "v1"
                        ? " · Historical live v1"
                        : ""}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {binding(plan) === "Desktop v1"
                ? "Legacy live replay uses blockwise wrist subtraction. Historical training centered, scaled and smoothed before sampling. Both live plans interpolate first."
                : binding(plan) === "Desktop v2"
                  ? "Corrected XYZ wrist centering · 63 positions followed by 63 velocities."
                  : "Custom layouts require a matching model and mask contract."}
            </small>
            <details>
              <summary>Edit ordered transformations</summary>
              <fieldset disabled={busy || !!active} className="embedded-editor">
                <Editor plan={plan} edit={edit} />
              </fieldset>
            </details>
          </section>
          <section>
            <h2>Source coverage</h2>
            {item.streams.map((k) => {
              const units = batch.units.filter((u) => u.stream === k);
              const count = units.reduce((n, u) => n + u.frames, 0);
              const seen = units.reduce((n, u) => n + u.detected, 0);
              return (
                <p key={k}>
                  {k === "hands" ? "Hands" : "Pose"} · {seen} / {count} frames observed ·{" "}
                  {count - seen} missing
                  {k === "pose"
                    ? " · " +
                      units.reduce((n, u) => n + (u.missing_shoulders ?? 0), 0) +
                      " missing shoulder anchors"
                    : ""}
                </p>
              );
            })}
            <small>
              {source.route === "raw"
                ? "Unmirrored image XYZ · observed order only. Capture timing and handedness are unknown."
                : "Unmirrored image XYZ · synchronized source timestamps and validity masks."}
            </small>
            <label>
              Preview sample
              <select
                disabled={!!active || busy}
                value={sample}
                onChange={(e) => select(Number(e.target.value))}
              >
                {samples.map((u) => (
                  <option key={u.ordinal} value={u.ordinal}>
                    Clip {u.ordinal + 1} · {u.detected} frames
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>Selected extraction IDs</summary>
              {relevant.map((u) => (
                <small key={u.extraction_id}>
                  Clip {u.ordinal + 1} · {u.stream} <code>{u.extraction_id}</code>
                </small>
              ))}
            </details>
            <h3>Development split</h3>
            <p>
              {source.train
                ? source.train +
                  " training · " +
                  source.validation +
                  " validation before exclusions"
                : "No approved split"}
            </p>
            <small>
              Grouped by signer and session. Per-clip normalization uses no fitted dataset
              statistics. Independent evaluation excluded.
            </small>
          </section>
          {!issue && <Output plan={plan} managed={null} />}
        </div>
        <div>
          <section className="next-step">
            <span className="job-eyebrow">Next action</span>
            <h2>
              {active
                ? "Follow the job"
                : blocked
                  ? "Check inputs"
                  : result
                    ? "Features registered"
                    : approved
                      ? "Build the processed dataset"
                      : "Preview a sample"}
            </h2>
            {blocked ? (
              <p>{blocked}</p>
            ) : (
              <>
                {changed && (
                  <small>Unsaved draft. Preview saves a new immutable plan version.</small>
                )}
                {failed && !changed && (
                  <p>
                    {current?.status === "cancelled"
                      ? "Execution cancelled."
                      : "Check source integrity, split membership, coverage and worker availability."}{" "}
                    Previous versions are preserved.
                  </p>
                )}
                {result && (
                  <p>
                    The processed dataset is saved.{" "}
                    <a href={"#experiments/" + item.experiment_id + "/model"}>Open Model →</a>
                  </p>
                )}
                {!active && (
                  <div className="actions">
                    <button
                      className={approved ? "" : "primary"}
                      disabled={busy}
                      onClick={() => void submit("preview")}
                    >
                      {approved
                        ? "Preview again"
                        : failed && !changed
                          ? "Retry preview"
                          : "Save plan and preview"}
                    </button>
                    {approved && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => void submit("build")}
                      >
                        {failed ? "Retry build" : result ? "Repeat build" : "Build features"}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
            {failure && (
              <p role="alert">
                Could not confirm submission. Check the current revision, source checksums and
                split.
              </p>
            )}
            {latest && (
              <p>
                <a href={"#jobs/" + latest.job.job_id}>Jobs &amp; lineage →</a>
              </p>
            )}
          </section>
          {view && approved?.summary && (
            <section className="preview-summary">
              <span className="job-eyebrow">Verified preview · Clip {sample + 1}</span>
              <h2>
                {view.shape.join(" × ")} · {view.valid.toLocaleString()} valid values
              </h2>
              <p>
                {approved.summary.pins.train} training · {approved.summary.pins.validation}{" "}
                validation · {excluded?.length} excluded
              </p>
              {!!excluded?.length && (
                <small>
                  Too few reliable observations for clips{" "}
                  {excluded.map((u) => u.ordinal + 1).join(", ")}.
                </small>
              )}
              <p>Estimated storage · {view.estimated_bytes.toLocaleString()} bytes</p>
              <Output plan={plan} managed={view} previewOnly />
            </section>
          )}
          {result && <Published entry={result} />}
          {latest && (
            <Selected
              id={latest.job.job_id}
              key={latest.job.job_id}
              update={update}
              denied={denied}
            />
          )}
          {prior?.available === false && (
            <p role="alert" className="notice">
              The saved output could not be verified. Restore the original managed artifact before
              reuse. Its receipt is preserved.
            </p>
          )}
          {prior && prior !== result && (
            <details>
              <summary>Previous dataset receipt</summary>
              <Published entry={prior} />
            </details>
          )}
          {!!history.length && (
            <section>
              <h2>Preparation history</h2>
              {history.map((r) => (
                <p key={r.job.job_id}>
                  <a href={"#jobs/" + r.job.job_id}>
                    {r.job.handler === "build" ? "Batch" : "Preview"} · {r.digest.slice(0, 8)} ·{" "}
                    {state(r.job)}
                  </a>
                  {r.inherited ? " · Reused" : ""}
                  {r.processed_id && (
                    <small>
                      Dataset <code>{r.processed_id}</code>
                    </small>
                  )}
                </p>
              ))}
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function Published({ entry }: { entry: Entry }) {
  const pins = entry.summary?.pins,
    output = entry.summary?.output;
  if (!pins || !output) return null;
  return (
    <section>
      <span className="job-eyebrow">Processed dataset</span>
      <h2>
        {entry.available === false
          ? "Output unavailable"
          : entry.inherited
            ? "Reused from original"
            : output.cache_hit
              ? "Verified cache hit"
              : "New feature version"}
      </h2>
      <p>
        {pins.eligible.length} samples · {output.size.toLocaleString()} bytes
      </p>
      <code>{entry.processed_id}</code>
      <details>
        <summary>Feature lineage</summary>
        <dl>
          {Object.entries({
            "Artifact ID": "processed-" + output.version,
            "Output SHA-256": output.sha256,
            Plan: entry.digest,
            Split: pins.split,
            "Ordered samples": pins.order,
            Implementation: pins.code,
            Projection: pins.adapter,
            Receipt: entry.job.output_id,
          }).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                <code>{v}</code>
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
