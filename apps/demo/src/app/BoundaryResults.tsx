import { useState } from "react";

import type { BoundaryReport } from "../accuracy/boundaryBenchmark";
import { modelNames } from "../modelBundle/comparisonModels";
import { prompts } from "./prompts";

type Result = BoundaryReport["results"][number];

function download(report: BoundaryReport) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "signlab-boundaries.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setting({
  id,
  preRoll,
  start,
  end,
  startFrames,
  settleFrames,
  cooldown,
  pauseFrames,
}: Result["recipe"]) {
  switch (id) {
    case "live":
      return "Original";
    case "pre-roll-3":
      return `Keep ${preRoll} earlier frames`;
    case "lower-start":
      return `Start threshold ${start}`;
    case "higher-end":
      return `End threshold ${end}`;
    case "start-2":
      return `Start after ${startFrames} frames`;
    case "settle-4":
      return `End after ${settleFrames} quiet frames`;
    case "cooldown-2":
      return `Cooldown of ${cooldown} frames`;
    case "bridge-pause":
      return `Allow ${pauseFrames} more pause frames`;
    default:
      return id;
  }
}

function counts(reasons: Record<string, number>) {
  return Object.entries(reasons)
    .map(
      ([key, count]) =>
        count + " " + key.replaceAll("_", " ").replace(/[A-Z]/g, " $&").toLowerCase(),
    )
    .join(", ");
}

function Comparison({ results }: { results: BoundaryReport["results"] }) {
  const [index, setIndex] = useState(0);
  const [sign, setSign] = useState("");
  const { models, frameCoverage } = results[0]!.metrics;
  function scores(metrics: Result["metrics"]) {
    const model = metrics.models[index]!;
    return model.bySign.find((row) => row.gesture === sign) ?? model.overall;
  }
  const { captured } = scores(results[0]!.metrics);
  return (
    <section className="panel boundary-results">
      <div className="row">
        <h2>Detector settings</h2>
        <div className="row">
          <label className="model-picker">
            Inspect model
            <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
              {models.map(({ modelId }, i) => (
                <option key={modelId} value={i}>
                  {modelNames[modelId]}
                </option>
              ))}
            </select>
          </label>
          <label className="model-picker">
            Sign
            <select value={sign} onChange={(event) => setSign(event.target.value)}>
              <option value="">All signs</option>
              {models[index]!.bySign.map(({ gesture }) => (
                <option key={gesture} value={gesture}>
                  {prompts[gesture][0]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <p className="tip">
        Each row compares the original and test setting on the same sign prompts. Gains count newly
        correct answers. Losses count previously correct answers that changed. Read each arrow from
        original to test on matched prompts. Different settings can exclude different prompts.
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Detector comparisons">
        <table aria-label="Gesture boundary comparisons">
          <thead>
            <tr>
              {[
                "Setting",
                "Matched",
                "Excluded",
                "Original correct",
                "Test correct",
                "Gains",
                "Losses",
                "Missed",
                "Extras",
                "Rest/min",
                "Motion/min",
                "Wait p95 (ms)",
              ].map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results.map(({ recipe, metrics, shortlisted }) => {
              const { idle, movement } = metrics.models[index]!;
              const { matched, total, excluded, baseline, candidate, gains, regressions } =
                scores(metrics);
              function pair(before: number | null, after: number | null, digits = 0) {
                const original = before?.toFixed(digits) ?? "—";
                const test = after?.toFixed(digits) ?? "—";
                if (recipe.id === "live" || (before === null && after === null)) return original;
                return original + " → " + test;
              }
              return (
                <tr key={recipe.id}>
                  <th scope="row" className={shortlisted ? "correct" : undefined}>
                    {setting(recipe)}
                    {shortlisted && " · Shortlisted"}
                  </th>
                  <td>
                    {matched} / {total}
                  </td>
                  <td>{excluded}</td>
                  <td>{matched ? baseline.correct : "—"}</td>
                  <td>
                    <b>{matched ? candidate.correct : "—"}</b>
                  </td>
                  <td>{matched ? gains : "—"}</td>
                  <td>{matched ? regressions : "—"}</td>
                  <td>{matched ? pair(baseline.missed, candidate.missed) : "—"}</td>
                  <td>{matched ? pair(baseline.extra, candidate.extra) : "—"}</td>
                  <td>{pair(idle.baseline.perMinute, idle.candidate.perMinute, 1)}</td>
                  <td>{pair(movement.baseline.perMinute, movement.candidate.perMinute, 1)}</td>
                  <td>{pair(metrics.baselineWaitMs.p95, metrics.simulatedWaitMs.p95)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="tip">
        The sign filter leaves the final three columns unchanged. Rest and motion show false
        activations per minute of matched no-sign checks. Wait p95 is the 95th percentile of
        simulated delays from last movement to clip completion. The simulation assumes every
        prediction is shown. Browser display latency is unavailable. A dash means there is
        insufficient data.
      </p>
      <details>
        <summary>Recording quality and exclusions</summary>
        <p className="tip">
          Original outcomes for this selection · {captured.correct} correct · {captured.wrong} wrong
          · {captured.missed} missed · {captured.extra} extra · {captured.unknown} unknown.{" "}
          {frameCoverage.processed} frames processed · {frameCoverage.skipped} callbacks skipped ·{" "}
          {frameCoverage.excludedPrompts} prompts outside frame counts.
        </p>
        {results.map(({ recipe, metrics }) => {
          const { idle, movement } = metrics.models[index]!;
          const reasons = [scores(metrics), idle, movement]
            .map((row, i) =>
              row.excluded ? ["Signs", "Rest", "Motion"][i] + " · " + counts(row.exclusions) : null,
            )
            .filter(Boolean);
          return reasons.length ? (
            <p className="tip" key={recipe.id}>
              <strong>{setting(recipe)}</strong> — {reasons.join(" / ")}
            </p>
          ) : null;
        })}
      </details>
    </section>
  );
}

export function BoundaryResults({ report }: { report: BoundaryReport }) {
  const { parity, results, decision } = report;
  const selected = results.find((result) => result.recipe.id === decision.selected);
  return (
    <>
      <section className="panel">
        <div className="row">
          <h2>Gesture boundary benchmark</h2>
          <button className="primary" onClick={() => download(report)}>
            Download benchmark
          </button>
        </div>
        <p className={parity.passed ? "tip" : "warning"} role="status">
          <strong>{parity.passed ? "Baseline verified." : "Baseline unverified."}</strong>{" "}
          {parity.eligible} eligible prompts · {parity.excluded} excluded · {parity.checkedClips}{" "}
          clips checked · {parity.checkedPredictions} predictions checked · {parity.mismatches}{" "}
          mismatches.
        </p>
        <p className="tip">
          {selected && selected.recipe.id !== "live" && (
            <strong>{setting(selected.recipe)}. </strong>
          )}
          {decision.reason}
        </p>
        <p className="tip">
          {report.captureHashesVerified
            ? "Recorded model hashes match the verified local models."
            : "We verified the replay models. This recording contains model IDs without hashes."}{" "}
          The download contains aggregate results and detector settings.
        </p>
      </section>
      {results.length > 0 && <Comparison results={results} />}
    </>
  );
}
