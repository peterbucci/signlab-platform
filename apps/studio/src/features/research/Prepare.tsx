import { Skeleton } from "../../app/Skeleton";
import { Identifier } from "../../app/Controls";
import { Icon } from "../../app/Icon";
import { Workflow, StageHeading } from "./Workflow";
import { useState, useCallback, useEffect, useRef } from "react";
import { request, state, terminal, Unpaired, type Summary } from "../../api/monitor";
import { Selected } from "../jobs/Monitor";
import { Editor } from "../plans/Editor";
import { PreviewSummary } from "./PreviewSummary";
import { Output } from "../plans/Output";
import {
  describe,
  digest,
  binding,
  baseline,
  presets,
  problem,
  type FeaturePlan,
} from "../plans/contract";
import { PreparationHistory, FeatureLineage, SampleCounts, type Entry } from "./PreparationHistory";
import { read } from "../plans/history";
import { verifyPreview } from "../plans/preview";
import { type Source, type Study, type Batch } from "./records";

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
  if (source && batch && history)
    return <Panel {...{ item, source, batch, history, load, denied, path, error }} />;
  return (
    <>
      <StageHeading index={2} item={item} title="Prepare" next={false} />
      {error && <p role="alert">Could not confirm the latest results. Reconnecting…</p>}
      {!batch || !source ? (
        <section>Register extraction outputs before preparing features.</section>
      ) : (
        !error && <Skeleton stage="prepare" label="Checking saved plans…" />
      )}
    </>
  );
}

function storageSize(bytes: number) {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  const unit = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  return (
    (bytes / 1000 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
    " " +
    units[unit]
  );
}

function localPlans() {
  try {
    return read().filter((p) => !p.archived);
  } catch {
    return [];
  }
}

const planDescriptions: Record<string, string> = {
  A: "Centers each hand pose on the wrist and tracks how the fingers move.",
  v1: "Reproduces the original live recognizer's wrist centering for historical comparisons.",
  "A-image": "Adds the wrist’s path through the image to the hand features.",
  "A-body": "Tracks the wrist relative to the shoulders alongside the hand features.",
  "A-arms": "Adds shoulder and elbow movement to the body-relative wrist path.",
  "A-forearm-left": "Adds the angle between the hand and the left forearm.",
  "A-forearm-right": "Adds the angle between the hand and the right forearm.",
  B: "Tracks the shape and movement of both hands separately.",
  C: "Combines both hands with wrist, elbow and shoulder movement.",
  "C-distance": "Includes the changing distance between the wrists.",
  "C-torso": "Includes shoulder and hip movement relative to the torso.",
  D: "Includes both wrists’ positions relative to the nose and mouth.",
};

const planNames: Record<string, string> = {
  A: "Single hand",
  v1: "Historical single hand",
  "A-image": "Hand + wrist path",
  "A-body": "Hand + body-relative wrist",
  "A-arms": "Hand + arms",
  "A-forearm-left": "Hand + left forearm",
  "A-forearm-right": "Hand + right forearm",
  B: "Both hands",
  C: "Both hands + arms",
  "C-distance": "Both hands + wrist distance",
  "C-torso": "Both hands + torso",
  D: "Both hands + face references",
};

function Panel({
  source,
  batch,
  item,
  history,
  load,
  denied,
  path,
  error,
}: {
  source: Source;
  batch: Batch;
  item: Study;
  history: Entry[];
  load: () => Promise<void>;
  denied: Denied;
  path: string;
  error: boolean;
}) {
  const latest = history[0];
  const [plan, edit] = useState<FeaturePlan>(latest?.recipe ?? baseline);
  const [editing, setEditing] = useState(false);
  const [sample, select] = useState(latest?.sample ?? 0);
  const [showPreview, setShowPreview] = useState(false);
  const [submitting, setSubmitting] = useState<"preview" | "build">();
  const busy = !!submitting;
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
  const checked = first?.digest === hash && first.summary?.preview ? first : undefined;
  const approved = checked?.sample === sample ? checked : undefined;
  const prior = history.find((r) => r.processed_id);
  const result = prior?.available && prior === latest && prior.digest === hash ? prior : undefined;
  const view = approved?.summary?.preview ?? null;
  const samples = batch.units.filter((u) => u.stream === "hands");
  function clipName(ordinal: number) {
    const sign = source.clip_labels?.[ordinal];
    const clip = "Clip " + (ordinal + 1);
    return sign ? sign.charAt(0).toUpperCase() + sign.slice(1) + " · " + clip : clip;
  }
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
    (!samples.some((s) => s.detected >= 10)
      ? "No clips have at least ten hand observations."
      : null);
  const missingPose = relevant.reduce(
    (n, u) => n + (u.stream === "pose" ? u.frames - u.detected : 0),
    0,
  );
  const needsShoulders = plan.groups.some(
    (g) =>
      g.reference === "shoulders" ||
      g.reference === "torso" ||
      g.scale === "shoulder-width" ||
      g.points.some((point) => point === "pose.11" || point === "pose.12"),
  );
  const missingShoulders = needsShoulders
    ? relevant.reduce((n, u) => n + (u.missing_shoulders ?? 0), 0)
    : 0;
  const selectedClip = samples.find((s) => s.ordinal === sample);
  const shortClip = (selectedClip?.detected ?? 0) < 10;
  const failed = current?.status === "failed" || current?.status === "cancelled";
  const choices = new Map<string, { name: string; plan: FeaturePlan }>();
  for (const option of [...presets, ...local]) {
    const id = digest(option.plan);
    if (!choices.has(id)) choices.set(id, option);
  }
  let custom = 0;
  for (const entry of [...history].reverse()) {
    if (!choices.has(entry.digest))
      choices.set(entry.digest, { name: "Custom plan " + ++custom, plan: entry.recipe });
  }
  const preset = presets.find((p) => digest(p.plan) === hash);
  function planName(id: string) {
    const choice = choices.get(id);
    if (!choice) return "your custom plan";
    return presets.includes(choice) && planNames[choice.name]
      ? choice.name + " · " + planNames[choice.name]
      : choice.name;
  }
  async function submit(action: "preview" | "build") {
    if (busy || active || blocked || (shortClip && action === "preview")) return;
    setSubmitting(action);
    fail(false);
    // Keep a preview pin on its build and retries, never pull in unrelated history.
    const parent =
      action === "build" &&
      approved &&
      (latest === approved || (failed && latest?.parent === approved.job.job_id))
        ? approved
        : undefined;
    const body = JSON.stringify({
      action,
      sample: action === "preview" ? sample : (parent?.sample ?? null),
      plan,
      batch: batch.job,
      preview: parent?.job.job_id ?? null,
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
      setSubmitting(undefined);
    }
  }
  const previewRunning = submitting === "preview" || (active && latest.job.handler === "preview");
  const dataset = result?.summary ?? (!active && !blocked ? checked?.summary : undefined);
  const eligible = new Set(dataset?.pins.eligible);
  const excluded = dataset ? samples.filter((u) => !eligible.has(u.ordinal)) : [];
  const changed = latest && latest.digest !== hash;
  const retry = failed && !changed ? latest?.job.handler : null;
  const study: Study = { ...item, preparing: result ? "registered" : item.preparing };
  return (
    <>
      <StageHeading
        index={2}
        item={study}
        title="Prepare"
        next={!!result && !blocked && !active && !busy && !error}
        dirty={hash !== (latest?.digest ?? digest(baseline)) || busy}
        lineage={
          <>
            {result && <FeatureLineage entry={result} />}
            <details>
              <summary>Selected extraction IDs</summary>
              <p>
                {source.route === "raw"
                  ? "Unmirrored image XYZ · observed order only. Capture timing and handedness are unknown."
                  : "Unmirrored image XYZ · synchronized source timestamps and validity masks."}
              </p>
              {relevant.map((u) => (
                <small key={u.extraction_id}>
                  {clipName(u.ordinal)} · {u.stream} <Identifier>{u.extraction_id}</Identifier>
                </small>
              ))}
            </details>
          </>
        }
      />
      {error && <p role="alert">Could not confirm the latest results. Reconnecting…</p>}
      <Workflow
        item={study}
        current={2}
        labels={{
          2: changed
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
                      : "Configure",
        }}
        limit={changed || !result ? 2 : undefined}
      />
      <div className="prepare-grid">
        <section className="prepare-plan">
          <h2>Feature configuration</h2>
          <label>
            Feature plan
            <span className="prepare-select-control">
              <select
                disabled={busy || !!active}
                value={choices.has(hash) ? hash : ""}
                onChange={(e) => {
                  const picked = choices.get(e.target.value);
                  if (picked) edit(picked.plan);
                }}
              >
                <option disabled value="">
                  Custom draft
                </option>
                {Array.from(choices, ([id, p]) => (
                  <option key={id} value={id}>
                    {p.name}
                    {p.name === "A"
                      ? " · Corrected desktop v2"
                      : p.name === "v1"
                        ? " · Historical live v1"
                        : ""}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" size={18} />
            </span>
          </label>

          <p>
            {preset
              ? planDescriptions[preset.name]
              : "Custom features follow the order of the groups below."}
          </p>
          <button
            className="edit-transformations"
            aria-expanded={editing}
            aria-controls="plan-editor"
            onClick={() => setEditing(!editing)}
          >
            <Icon name="chevronDown" size={16} />
            Edit transformations
          </button>
        </section>
        {issue ? (
          <section className="prepare-input">
            <h2>Expected model input</h2>
            <p>Resolve the feature configuration error to see the input dimensions.</p>
          </section>
        ) : (
          <Output plan={plan} managed />
        )}
        <fieldset
          disabled={busy || !!active}
          className="embedded-editor"
          id="plan-editor"
          hidden={!editing}
          aria-label="Edit transformations"
        >
          <Editor plan={plan} edit={edit} />
        </fieldset>
        <section className="prepare-action" aria-label="Feature preparation">
          <div className="prepare-toolbar">
            <button
              className="preview-toggle"
              aria-expanded={showPreview}
              aria-controls="transformation-preview"
              onClick={() => setShowPreview(!showPreview)}
            >
              <Icon name="chevronDown" size={17} /> Preview transformations
              <small>Optional</small>
            </button>
            {!blocked && (!active || previewRunning) && (
              <div className="actions">
                <button
                  className={result ? "" : "primary"}
                  disabled={busy || !!active}
                  onClick={() => void submit("build")}
                >
                  {retry === "build" ? "Retry build" : result ? "Repeat build" : "Build features"}
                </button>
              </div>
            )}
          </div>
          {dataset && !previewRunning && (
            <div className="build-summary" role="status">
              <h3>
                {result ? (
                  <>
                    <Icon name="check" size={17} /> Dataset prepared
                  </>
                ) : (
                  "Dataset estimate"
                )}
              </h3>
              <SampleCounts pins={dataset.pins} total={samples.length} />
              {dataset.preview && (
                <span>Estimated storage · {storageSize(dataset.preview.estimated_bytes)}</span>
              )}
              {dataset.output && <span>Stored size · {storageSize(dataset.output.size)}</span>}
              {excluded.length > 3 ? (
                <details className="excluded-examples">
                  <summary>Examples with fewer than 10 hand observations</summary>
                  <p>{excluded.map((u) => clipName(u.ordinal)).join(", ")}</p>
                </details>
              ) : (
                excluded.length > 0 && (
                  <small>
                    {excluded.length === 1 ? "Clip " : "Clips "}
                    {excluded.map((u) => u.ordinal + 1).join(", ")}
                    {excluded.length === 1 ? " has" : " have"} fewer than 10 hand observations.
                  </small>
                )
              )}
            </div>
          )}
          {!result && prior?.available && !active && !blocked && !retry && (
            <p className="build-note" role="status">
              {prior.digest !== hash
                ? "Your last build used " +
                  planName(prior.digest) +
                  ". Build again to apply " +
                  planName(hash) +
                  "."
                : latest?.job.handler === "preview" && !failed
                  ? "You previewed a clip after the last build. Build again to continue to Model."
                  : "Build again to use this configuration in Model."}
            </p>
          )}
          {!blocked && (missingPose > 0 || missingShoulders > 0) && (
            <p className="prepare-block" role="status">
              {missingShoulders > 0
                ? "Shoulder landmarks are missing in " +
                  missingShoulders +
                  (missingShoulders === 1 ? " frame." : " frames.")
                : "Pose landmarks are missing in " +
                  missingPose +
                  (missingPose === 1 ? " frame." : " frames.")}{" "}
              Review coverage in Extract.
            </p>
          )}
          <div id="transformation-preview" hidden={!showPreview}>
            <div className="prepare-controls">
              <label>
                Sign example
                <span className="prepare-select-control">
                  <select
                    disabled={!!active || busy}
                    value={sample}
                    onChange={(e) => select(Number(e.target.value))}
                  >
                    {samples.map((u) => (
                      <option key={u.ordinal} value={u.ordinal}>
                        {clipName(u.ordinal)} · {u.frames} frames
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={18} />
                </span>
              </label>
              <button
                disabled={busy || !!active || !!blocked || shortClip}
                onClick={() => void submit("preview")}
              >
                {previewRunning
                  ? "Previewing…"
                  : approved
                    ? "Preview again"
                    : retry === "preview" && latest?.sample === sample
                      ? "Retry preview"
                      : "Run preview"}
              </button>
            </div>
            {shortClip && !blocked ? (
              <p role="status">
                This clip has fewer than ten hand observations. Select another clip to preview.
              </p>
            ) : result && !previewRunning ? (
              <p className="preview-help">
                If you run another preview, you’ll need to rebuild before continuing to Model.
              </p>
            ) : (
              !blocked &&
              !view &&
              !previewRunning && (
                <p className="preview-help">
                  See how the selected transformations affect one sign example. Studio checks the
                  full dataset during the preview.
                </p>
              )
            )}
            {view && selectedClip && !previewRunning && (
              <PreviewSummary plan={plan} frames={selectedClip.frames} preview={view} />
            )}
          </div>
          {latest?.job.handler === "preview" && active && (
            <Selected
              compactPreview
              id={latest.job.job_id}
              key={latest.job.job_id}
              update={update}
              denied={denied}
            />
          )}
          {blocked ? (
            <div className="prepare-block" role="status">
              <h3>Check inputs</h3>
              <p>{blocked}</p>
            </div>
          ) : latest && retry === "preview" && !active ? (
            <p role="status">
              {current?.status === "cancelled" ? "Preview cancelled." : "Preview failed."}{" "}
              <a href={"#jobs/" + latest.job.job_id}>View job</a>
            </p>
          ) : (
            retry === "build" && (
              <p>
                {current?.status === "cancelled"
                  ? "Execution cancelled."
                  : "Check source integrity, split membership, coverage and worker availability."}{" "}
                Previous versions are preserved.
              </p>
            )
          )}
          {failure && (
            <p role="alert">
              Could not confirm submission. Check the current revision, source checksums and split.
            </p>
          )}
          {latest?.job.handler === "build" && latest.job.status !== "succeeded" && (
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
              reuse. The build is still listed in preparation history.
            </p>
          )}
        </section>
        {!!history.length && (
          <div className="prepare-info">
            <PreparationHistory
              history={history}
              prior={prior}
              total={samples.length}
              planName={planName}
              clipName={clipName}
            />
          </div>
        )}
      </div>
    </>
  );
}
