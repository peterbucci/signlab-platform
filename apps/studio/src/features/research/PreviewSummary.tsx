import { useId, useState } from "react";
import type { FeaturePlan, Preview } from "../plans/contract";

const stageNames: Record<string, string> = {
  observations: "Original landmarks",
  resample: "Resampling",
  center: "Wrist centering",
  scale: "Scale normalization",
  smooth: "Motion smoothing",
  "append-velocity": "Velocity calculation",
  standardize: "Standardization",
};

function stageName(name: string, plan: FeaturePlan) {
  if (name === "center" && plan.groups.some((g) => g.kind === "desktop-v1"))
    return "Historical centering";
  const match = /^g(\d+)\./.exec(name);
  if (!match) return stageNames[name] ?? name;
  const index = Number(match[1]);
  const group = plan.groups[index];
  if (!group) return name;
  const measurement = group.kind.startsWith("desktop-")
    ? group.hand === "primary"
      ? "Primary hand"
      : "Secondary hand"
    : group.kind === "position"
      ? ["Position", "Velocity", "Acceleration"][group.derivative]
      : (group.kind === "distance" ? "Distance" : "Orientation") +
        ["", " change", " acceleration"][group.derivative];
  return "Group " + (index + 1) + " · " + measurement;
}

function Validity({ valid, total }: { valid: number; total: number }) {
  const [open, show] = useState(false);
  const id = useId();
  if (!total) return <span>No values</span>;
  const rounded = Math.round((valid / total) * 1000) / 10;
  const label =
    valid === total
      ? "100%"
      : rounded === 100
        ? ">99.9%"
        : rounded === 0 && valid
          ? "<0.1%"
          : rounded + "%";
  return (
    <span
      className="preview-validity"
      onPointerEnter={() => show(true)}
      onPointerLeave={() => show(false)}
    >
      <button
        type="button"
        aria-describedby={id}
        onFocus={() => show(true)}
        onBlur={() => show(false)}
        onClick={() => show(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") show(false);
        }}
      >
        {label}
      </button>
      <span id={id} role="tooltip" hidden={!open}>
        {valid.toLocaleString()} of {total.toLocaleString()} valid
      </span>
    </span>
  );
}

export function PreviewSummary({
  plan,
  preview,
  frames,
}: {
  plan: FeaturePlan;
  preview: Preview;
  frames: number;
}) {
  return (
    <section className="preview-summary" aria-label="Sign example results">
      <dl className="preview-metrics" aria-live="polite">
        <div>
          <dt>Input frames</dt>
          <dd>{frames.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Output time steps</dt>
          <dd>{preview.shape[0]}</dd>
        </div>
        <div>
          <dt>Features per step</dt>
          <dd>{preview.shape[1]}</dd>
        </div>
        <div>
          <dt>Valid values</dt>
          <dd>
            <Validity valid={preview.valid} total={preview.total} />
          </dd>
        </div>
      </dl>
      <details>
        <summary>Processing stages</summary>
        <table aria-label="Processing stages">
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Shape</th>
              <th scope="col">Valid values</th>
            </tr>
          </thead>
          <tbody>
            {preview.stages.map((step, index) => (
              <tr key={index}>
                <th scope="row">{stageName(step.name, plan)}</th>
                <td>{step.shape.join(" × ")}</td>
                <td>
                  <Validity valid={step.valid} total={step.total} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
