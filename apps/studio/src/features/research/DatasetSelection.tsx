import { Icon } from "../../app/Icon";
import { useId, useState } from "react";
import { approvedUse, hasDevelopmentSplit, type Source } from "./records";

const origins: Record<string, string> = {
  synthetic: "Synthetic",
  licensed: "Licensed",
  participant: "Participant recordings",
};

const count = (n: number, singular: string, plural = singular + "s") =>
  `${n.toLocaleString()} ${n === 1 ? singular : plural}`;

function signExampleIssues(source: Source): string[] {
  const missingGroups = Math.max(0, source.eligible - source.grouped);
  const excludedUngrouped = Math.max(0, source.excluded - source.missing_files);
  const exclusionReasons = [
    source.missing_files > 0 ? count(source.missing_files, "unavailable file") : "",
    excludedUngrouped > 0
      ? count(
          excludedUngrouped,
          "video without confirmed groups",
          "videos without confirmed groups",
        )
      : "",
  ].filter(Boolean);
  return [
    source.duplicates > 0 ? count(source.duplicates, "duplicate clip") : "",
    source.excluded > 0
      ? count(source.excluded, "excluded clip") +
        (exclusionReasons.length ? ` (${exclusionReasons.join("; ")})` : "")
      : "",
    source.unmatched > 0
      ? count(source.unmatched, "unmatched clip") + " (missing signer/session IDs)"
      : "",
    missingGroups > 0 && missingGroups !== source.unmatched
      ? count(missingGroups, "eligible example") + " missing signer/session IDs"
      : "",
  ].filter(Boolean);
}

function SignExampleIssues({ issues }: { issues: string[] }) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  return (
    <span
      className="dataset-example-issues"
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="dataset-issue-trigger"
        aria-label="Review sign example issues"
        aria-describedby={tooltipId}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <Icon name="alertCircle" size={16} />
      </button>
      <span className="dataset-issue-tooltip" id={tooltipId} role="tooltip" hidden={!open}>
        {issues.map((issue) => (
          <span key={issue}>{issue}</span>
        ))}
      </span>
    </span>
  );
}

export function DatasetSelection({
  sources,
  source,
  value,
  disabled,
  onChange,
}: {
  sources: Source[];
  source?: Source;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const registered = sources.filter((s) => s.id);
  return (
    <section className="dataset-selection">
      <div className="between dataset-selection-heading">
        <h2>Select a dataset</h2>
        <a className="btn dataset-manage" href="#datasets">
          <Icon name="db" size={16} />
          Manage datasets
        </a>
      </div>
      <label className="dataset-select">
        Dataset version
        <span className="dataset-select-control">
          <select
            aria-label="Dataset version"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Choose a registered dataset</option>
            {registered.map((s) => (
              <option key={s.id} value={s.id ?? ""}>
                {s.dataset}
                {registered.some((other) => other.id !== s.id && other.dataset === s.dataset)
                  ? " · " + s.id?.slice(0, 8)
                  : ""}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" size={18} />
        </span>
      </label>
      {source ? (
        <DatasetSummary source={source} />
      ) : (
        <p className="dataset-empty">
          {registered.length
            ? "Select a dataset to preview its contents."
            : "No registered datasets yet. Open Manage datasets to register a source."}
        </p>
      )}
    </section>
  );
}

export function DatasetSummary({ source }: { source: Source }) {
  const syntheticNote = useId();
  const synthetic = source.origin === "synthetic";
  const classes = Object.entries(source.classes);
  const development = hasDevelopmentSplit(source);
  const unassigned = Math.max(0, source.eligible - source.train - source.validation);
  const issues = signExampleIssues(source);
  return (
    <div className="dataset-summary">
      <h3>Dataset overview</h3>
      <dl className="dataset-metrics">
        <div>
          <dt>
            <span>Sign examples</span>
            {issues.length > 0 && (
              <SignExampleIssues key={source.id ?? source.digest} issues={issues} />
            )}
          </dt>
          <dd>
            <span>{source.eligible.toLocaleString()}</span>
          </dd>
        </div>
        <div>
          <dt>Unique signs</dt>
          <dd>
            <span>{classes.length.toLocaleString()}</span>
          </dd>
        </div>
      </dl>
      <dl className="dataset-facts">
        <div>
          <dt>Dataset type</dt>
          <dd aria-describedby={synthetic ? syntheticNote : undefined}>
            <span>{origins[source.origin] ?? source.origin}</span>
            {synthetic && <sup aria-hidden="true">*</sup>}
          </dd>
        </div>
        <div>
          <dt>Dataset contains</dt>
          <dd>{source.route === "video" ? "Recorded videos" : "Existing hand landmarks"}</dd>
        </div>
      </dl>
      <div className="dataset-breakdowns">
        <div>
          <h3>Sign distribution</h3>
          {classes.length ? (
            <dl className="dataset-class-list">
              {classes.map(([name, count]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{count.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>No eligible sign classes.</p>
          )}
        </div>
        <div>
          <h3>Training &amp; validation split</h3>
          <dl className={"dataset-split" + (development ? "" : " no-split")}>
            <div>
              <dt>Training</dt>
              <dd>{development ? source.train : "—"}</dd>
            </div>
            <div>
              <dt>Validation</dt>
              <dd>{development ? source.validation : "—"}</dd>
            </div>
            {development && unassigned > 0 && (
              <div>
                <dt>Outside split</dt>
                <dd>{unassigned}</dd>
              </div>
            )}
          </dl>
          {!development && <p className="dataset-split-note">No approved split</p>}
        </div>
      </div>
      <div className="dataset-summary-footer">
        {synthetic && (
          <p className="dataset-type-note" id={syntheticNote}>
            * Generated for workflow testing only.
          </p>
        )}
        <details>
          <summary>Dataset details</summary>
          <dl className="dataset-detail-facts">
            <div>
              <dt>Signer/session coverage</dt>
              <dd>
                {source.grouped} / {source.eligible} examples
              </dd>
            </div>
            <div>
              <dt>Approved use</dt>
              <dd>{approvedUse(source)}</dd>
            </div>
          </dl>
        </details>
      </div>
    </div>
  );
}
