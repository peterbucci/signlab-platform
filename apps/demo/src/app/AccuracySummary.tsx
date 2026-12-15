import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { gestures, type AccuracyReport } from "../accuracy/guidedTest";
import { modelNames } from "../modelBundle/comparisonModels";
import { prompts } from "./prompts";

function download(report: AccuracyReport) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "signlab-accuracy.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AccuracySummary({
  report,
  restart,
  children,
  reveal,
}: {
  report: AccuracyReport;
  restart: () => void;
  children?: ReactNode;
  reveal?: () => void;
}) {
  const { attempts, models, frames, finalizationToPresentationMs: delay } = report;
  return (
    <main className="wrap accuracy">
      <div className="heading">
        <div>
          <h1>{report.complete ? "Test complete" : "Partial results"}</h1>
          <p className="intro">
            {attempts} of 50 signs · {report.controls} of 10 no-sign checks · Camera off
          </p>
        </div>
        {reveal ? (
          <button onClick={reveal}>Reveal all results</button>
        ) : (
          <button className="primary" onClick={() => download(report)}>
            Download summary
          </button>
        )}
      </div>
      {reveal ? (
        <section className="panel">
          <h2>Blind review</h2>
          <p className="tip">
            Save each selection before seeing its predictions. Revealing all results unlocks the
            summary and downloads, and makes any remaining edits exploratory.
          </p>
        </section>
      ) : (
        <section className="panel">
          <h2>Model accuracy</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Scores">
            <table aria-label="Model accuracy">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Accuracy</th>
                  <th>Correct</th>
                  <th>Wrong</th>
                  <th>Missed</th>
                  <th>Extra</th>
                  <th>False activations</th>
                </tr>
              </thead>
              <tbody>
                {models.map((row) => (
                  <tr key={row.modelId}>
                    <th scope="row">{modelNames[row.modelId]}</th>
                    <td>
                      <b>
                        {attempts ? Number(((100 * row.correct) / attempts).toFixed(1)) + "%" : "—"}
                      </b>
                    </td>
                    <td>{row.correct}</td>
                    <td>{row.wrong}</td>
                    <td>{row.missed}</td>
                    <td>{row.extra}</td>
                    <td>{report.controls ? row.falseActivations : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tip">
            The first visible prediction counts. A prompt without one is a miss. Later predictions
            count as extras. False activations are predictions during no-sign checks.
          </p>
          <dl>
            <div>
              <dt>Processed FPS</dt>
              <dd>{frames.processedFps?.toFixed(1) ?? "—"}</dd>
            </div>
            <div>
              <dt>Dropped frames</dt>
              <dd>{frames.dropped ?? "Unknown"}</dd>
            </div>
            <div>
              <dt>Result delay · p95</dt>
              <dd>{delay.p95 === null ? "—" : Math.round(delay.p95) + " ms"}</dd>
            </div>
          </dl>
          <p className="tip">
            Delay estimates time from detector finalization to display across all models (
            {delay.count} samples). It excludes the time spent waiting for movement to stop.
          </p>
        </section>
      )}
      {children}
      {!reveal && (
        <section className="panel">
          <h2>Correct by sign</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Sign breakdown">
            <table aria-label="Correct by sign">
              <thead>
                <tr>
                  <th>Sign</th>
                  {models.map((m) => (
                    <th key={m.modelId}>{modelNames[m.modelId]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {gestures.map((g, i) => (
                  <tr key={g}>
                    <th scope="row">{prompts[g][0]}</th>
                    {models.map((m) => {
                      const row = m.bySign[i]!;
                      return (
                        <td key={m.modelId}>
                          {row.attempts ? row.correct + " / " + row.attempts : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tip">
            Scores assume you followed each prompt. Only finished windows count. Download the local
            JSON summary to see which signs were confused. Leaving this page clears the results.
          </p>
        </section>
      )}
      <div className="actions">
        <button onClick={restart}>New test</button>
        <Link to="/">Back to demo</Link>
      </div>
    </main>
  );
}
