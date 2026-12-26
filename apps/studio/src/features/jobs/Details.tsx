import { Identifier } from "../../app/Controls";
import { useState } from "react";
import { state, terminal, type Batch, type Transport } from "../../api/monitor";
import "./monitor.css";

const labels = {
  submitted: "Queued for a worker",
  claimed: "Worker acquired lease",
  progress: "Differences processed",
  expired: "Lease expired",
  transient: "Temporary worker failure",
  invalid_output: "Output verification failed",
  handler_error: "Worker stopped with an error",
  cancelled: "Cancelled by operator",
  succeeded: "Verified receipt published",
};

export function Details({
  batch,
  transport,
  cancel,
  compactPreview,
}: {
  batch: Batch;
  transport: Transport;
  cancel?: () => void;
  compactPreview?: boolean;
}) {
  const [showAll, setAll] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { job, events } = batch;
  const scoring = job.handler === "score";
  const fitting = job.handler === "fit";
  const preparing = job.handler === "preview" || job.handler === "build";
  const intake = preparing || job.handler === "raw" || job.handler === "video";
  const work = preparing
    ? job.handler === "preview"
      ? "Checking samples"
      : "Building features"
    : job.handler === "raw"
      ? "Registering raw hands"
      : "Extracting landmarks";
  const latest = events
    .slice()
    .reverse()
    .find((e) => e.kind === "progress" && e.ordinal === job.attempts);
  const attempts = events.filter((e) => e.kind === "claimed").reverse();
  const rows = events
    .filter((e) => showAll || e.kind !== "progress" || e.seq === latest?.seq)
    .reverse();
  const waiting = job.status === "queued";
  const done = terminal(job);
  const disconnected = transport === "Disconnected";
  const expired = job.status === "running" && job.lease_expired;
  const compact = compactPreview && job.handler === "preview";
  const controls = !done && cancel && (
    <div className="job-controls">
      {confirm ? (
        <>
          <button
            className="danger"
            disabled={disconnected}
            onClick={() => {
              setConfirm(false);
              cancel();
            }}
          >
            Confirm cancellation
          </button>
          <button onClick={() => setConfirm(false)}>Keep running</button>
        </>
      ) : (
        <button className="danger" disabled={disconnected} onClick={() => setConfirm(true)}>
          {compact ? "Cancel" : "Cancel job"}
        </button>
      )}
    </div>
  );
  if (compact) {
    const count = !waiting && !expired ? latest : undefined;
    const message = disconnected
      ? "Reconnecting to preview…"
      : job.status === "failed"
        ? "Preview failed."
        : job.status === "cancelled"
          ? "Preview cancelled."
          : done || (count && count.completed === count.total)
            ? "Verifying preview…"
            : waiting || expired
              ? job.attempts
                ? "Retrying preview…"
                : "Waiting to preview…"
              : "Preparing preview…";
    return (
      <div className="preview-progress" data-status={job.status}>
        <div>
          <div role="status">
            <strong>{message}</strong>
            {count && !done && (
              <span>
                {count.completed} of {count.total} examples checked
              </span>
            )}
          </div>
          {!done && (
            <progress
              aria-label="Preview progress"
              value={count?.completed ?? undefined}
              max={count?.total ?? 1}
            />
          )}
        </div>
        <a href={"#jobs/" + job.job_id}>View job</a>
        {controls}
      </div>
    );
  }
  const title = job.stage[0]?.toUpperCase() + job.stage.slice(1);
  return (
    <div className="job-detail" data-cursor={job.event_seq}>
      <section className="job-lead">
        <div className="row">
          <span className="job-eyebrow">
            {scoring
              ? "Generated independent evaluation"
              : fitting
                ? "Development fit"
                : preparing
                  ? job.handler === "preview"
                    ? "Feature preview"
                    : "Feature batch"
                  : intake
                    ? job.handler === "raw"
                      ? "Raw landmarks"
                      : "MediaPipe video"
                    : "Synthetic"}{" "}
            · {title}
          </span>
          <span className={"job-state " + job.status}>{state(job)}</span>
        </div>
        <div className="row job-meter-title">
          <h2>
            {job.status === "succeeded"
              ? "Output verified"
              : waiting
                ? "Waiting for a worker"
                : expired
                  ? "Lease expired"
                  : done
                    ? "Execution stopped"
                    : latest && latest.completed === latest.total
                      ? "Verifying output"
                      : scoring
                        ? "Evaluating recordings"
                        : fitting
                          ? "Training model"
                          : intake
                            ? work
                            : "Computing differences"}
          </h2>
          {latest && !waiting && (
            <strong>
              {latest.completed} / {latest.total}
            </strong>
          )}
        </div>
        {latest && !waiting && (
          <progress
            aria-label={
              scoring
                ? "Scored recordings"
                : fitting
                  ? "Completed epochs"
                  : intake
                    ? "Completed clips"
                    : "Completed differences"
            }
            value={latest.completed ?? 0}
            max={latest.total ?? 1}
          />
        )}
        <div className="row">
          <small>
            {job.attempts
              ? "Attempt " + job.attempts + " of " + job.max_attempts
              : "No attempt yet"}
            {job.seed !== null ? " · Seed " + job.seed : ""}
          </small>
          <span role="status" className={"job-link" + (disconnected ? " down" : "")}>
            {transport === "Complete" ? "Final state" : transport}
          </span>
        </div>
        {disconnected && (
          <p role="alert">Showing the last confirmed state. Reconnecting automatically.</p>
        )}
        {expired && (
          <p>The previous worker can no longer publish. Waiting for the queue to recover.</p>
        )}
        {job.status === "failed" && <p>Review the last attempt below. No result was published.</p>}
        {job.status === "cancelled" && <p>The lease is closed. No result was published.</p>}
        {controls}
      </section>
      <div className="job-panels">
        <section>
          <div className="row">
            <h2>Activity</h2>
            <button className="job-filter" aria-pressed={showAll} onClick={() => setAll(!showAll)}>
              {showAll ? "Key events" : "All events"}
            </button>
          </div>
          <ol className="job-log" aria-label="Recorded events" tabIndex={0}>
            {rows.map((e) => (
              <li key={e.seq}>
                <span className={"job-dot " + e.kind} />
                <div>
                  <strong>
                    {scoring && e.kind === "progress"
                      ? "Recordings scored"
                      : fitting && e.kind === "progress"
                        ? "Epoch completed"
                        : intake && e.kind === "progress"
                          ? "Clips checked"
                          : labels[e.kind]}
                    {e.kind === "progress" ? " · " + e.completed + "/" + e.total : ""}
                  </strong>
                  <small>
                    Event {e.seq}
                    {e.ordinal ? " · Attempt " + e.ordinal : ""}
                  </small>
                </div>
                <time dateTime={e.occurred_at}>
                  {new Date(e.occurred_at).toLocaleTimeString("en-GB")}
                </time>
              </li>
            ))}
          </ol>
          {batch.trimmed_through > 0 && (
            <small>All transitions and the latest 16 progress samples are retained.</small>
          )}
        </section>
        <section>
          <h2>Attempt history</h2>
          {attempts.length === 0 && <p>Execution has yet to start.</p>}
          {attempts.map((a) => {
            const last = events
              .slice()
              .reverse()
              .find((e) => e.ordinal === a.ordinal && e.kind !== "progress");
            return (
              <div className="job-attempt" key={a.seq}>
                <strong>Attempt {a.ordinal}</strong>
                <small>
                  {last && last.kind !== "claimed"
                    ? labels[last.kind]
                    : expired
                      ? "Lease expired"
                      : "Lease acquired"}
                </small>
                <details>
                  <summary>Attempt ID</summary>
                  <Identifier>{a.attempt_id}</Identifier>
                </details>
              </div>
            );
          })}
          <details className="job-ids">
            <summary>Lineage & identifiers</summary>
            <dl>
              {[
                ["Experiment", job.experiment_id],
                ["Revision", job.revision_id],
                ["Training run", job.run_id],
                ["Job", job.job_id],
                ["Verified receipt · SHA-256", job.output_id],
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        <Identifier>{value}</Identifier>
                      </dd>
                    </div>
                  ),
              )}
            </dl>
          </details>
        </section>
      </div>
    </div>
  );
}
