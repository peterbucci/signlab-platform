import { useState } from "react";
import { classifiers, inputs, clips, compare, percent, seeds, type Cohort } from "./study";
import { PageLink } from "./Links";
import "./study.css";

type Selection = {
  fixed: string;
  cohort: Cohort;
  onChange: (fixed: string) => void;
  compact?: boolean;
};

const metrics = [
  {
    key: "mean",
    title: "Validation accuracy",
    min: 0.9,
    max: 1,
    scale: "Scale from 90% to 100%",
    format: percent,
  },
  {
    key: "median",
    title: "CPU median",
    min: 0,
    max: 15,
    scale: "0–15 ms · Warmed model calls only",
    format: (v: number) => v.toFixed(2) + " ms",
  },
  {
    key: "p95",
    title: "CPU 95th percentile",
    min: 0,
    max: 40,
    scale: "0–40 ms · Warmed model calls only",
    format: (v: number) => v.toFixed(2) + " ms",
  },
  {
    key: "parameters",
    title: "Parameters",
    min: 0,
    max: 60000,
    scale: "0–60,000 trainable parameters",
    format: (v: number) => v.toLocaleString("en-US"),
  },
] as const;

export function StudyChart({ fixed, cohort, onChange, compact = false }: Selection) {
  const [metricKey, setMetricKey] = useState<string>("mean");
  const metric = metrics.find((option) => option.key === metricKey) ?? metrics[0];
  const rows = compare(fixed, cohort);
  return (
    <section className="card study-chart" aria-label="Study comparison">
      <div className="between">
        <h2 className="sub">{metric.title}</h2>
        <span className="eyebrow">{seeds.length} seeds</span>
      </div>
      <div className="chart-controls">
        <label>
          {compact ? "Classifier" : "Hold constant"}
          <select value={fixed} onChange={(event) => onChange(event.currentTarget.value)}>
            <optgroup label="Classifier">
              {classifiers.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </optgroup>
            {!compact && (
              <optgroup label="Input">
                {inputs.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {!compact && (
          <label>
            Measure
            <select
              value={metric.key}
              onChange={(event) => setMetricKey(event.currentTarget.value)}
            >
              {metrics.map((item) => (
                <option value={item.key} key={item.key}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true">
        {rows.map((row) => (
          <div key={row.label} className="study-row">
            <div className="between">
              <span>{row.label}</span>
              <strong>{metric.format(row[metric.key])}</strong>
            </div>
            <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
              <rect
                width={(100 * (row[metric.key] - metric.min)) / (metric.max - metric.min)}
                height="12"
              />
            </svg>
          </div>
        ))}
        <small>
          {metric.scale} ·{" "}
          {metric.key === "mean"
            ? `${clips(cohort)} ${cohort === "matched" ? "shared" : "total"} clips`
            : "Same for both cohorts"}
        </small>
      </div>
    </section>
  );
}

export function ResearchPreview() {
  const [model, setModel] = useState("Mamba");
  return (
    <section className="duo page">
      <div>
        <div className="eyebrow">Inside the research</div>
        <h2>
          Does the wrist
          <br />
          make a difference?
        </h2>
        <p className="lead">
          Tracking the wrist’s path through the image helped all three classifiers recognize five
          isolated signs on the same validation clips.
        </p>
        <div className="actions">
          <PageLink to={"/research?model=" + encodeURIComponent(model)} primary>
            Explore the evidence
          </PageLink>
        </div>
      </div>
      <StudyChart fixed={model} cohort="matched" onChange={setModel} compact />
    </section>
  );
}
