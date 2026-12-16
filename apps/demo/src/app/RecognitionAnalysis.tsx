import { useMemo, useState } from "react";

import type { ReviewAttempt } from "../accuracy/attemptReview";
import type { ReviewEntry } from "../accuracy/boundaryReview";
import { gestures, type AccuracyReport, type CompletedPrompt } from "../accuracy/guidedTest";
import {
  analyzeSession,
  type AnalysisCounts,
  type RecognitionReport,
} from "../accuracy/pairedAnalysis";
import { modelNames } from "../modelBundle/comparisonModels";
import { downloadSummary } from "./downloadSummary";
import { prompts } from "./prompts";
import "./recognitionAnalysis.css";

const exclusions = {
  notRecorded: "review was off",
  unreviewed: "no first blind score",
  duplicate: "duplicate recording",
  mismatch: "source, model or settings mismatch",
  truncated: "truncated window",
  incomplete: "missing or incomplete observations",
  short: "fewer than 10 tracked frames",
  gap: "gap over 100 ms",
  reset: "tracking reset",
  invalidAutomatic: "unusable automatic clip",
  changedResult: "different prediction on identical input",
};
const invalid = {
  invalid: "invalid frame",
  multiple_hands: "multiple hands",
  overflow: "frame limit reached",
  unfinished: "unfinished gesture",
  short: "too short",
  gap: "gap over 100 ms",
  reset: "tracking reset",
  incomplete: "incomplete input",
  notSubmitted: "never sent for scoring",
  notShown: "never displayed",
};
const tracking = {
  noFrames: "no frames",
  noHand: "no hand",
  handLoss: "hand lost mid-prompt",
  gap: "gap over 100 ms",
  reset: "tracking reset",
};

function reasons<K extends string>(values: Record<NoInfer<K>, number>, names: Record<K, string>) {
  return (Object.keys(names) as K[])
    .filter((k) => values[k])
    .map((k) => values[k] + " " + names[k])
    .join(" · ");
}

function Rate({ label, count, pairs }: { label: string; count: number; pairs: number }) {
  const percent = Number(((100 * count) / pairs).toFixed(1));
  return (
    <div className="analysis-rate">
      <span>{label}</span>
      <strong>{percent}%</strong>
      <span>
        {count} / {pairs}
      </span>
      <div aria-hidden="true">
        <i style={{ width: percent + "%" }} />
      </div>
    </div>
  );
}

function PairCard({ name, row }: { name: string; row: AnalysisCounts }) {
  return (
    <article className="analysis-model">
      <h3>{name}</h3>
      <Rate label="Automatic" count={row.automaticCorrect} pairs={row.pairs} />
      <Rate label="Reviewed" count={row.reviewedCorrect} pairs={row.pairs} />
      <div className="analysis-delta">
        <span>{row.improved} improved</span>
        <span>{row.worsened} worsened</span>
        <span>{row.unchanged} unchanged</span>
      </div>
      <p>
        {row.pairedMisses
          ? `Misses recovered · ${row.recoveredMisses} / ${row.pairedMisses}`
          : "No automatic misses in these pairs"}
      </p>
    </article>
  );
}

const advice = {
  collect:
    "Repeat the blind test across more signs. These results don’t identify a single next experiment.",
  tracking:
    "Compare hand tracking on the same recordings in the browser and desktop app. Check the frames around each loss or gap.",
  boundaries:
    "Replay the same movements with different start and end rules. Check for both recovered misses and regressions.",
  classification:
    "Compare model inputs for repeated wrong labels on clean clips. Check preprocessing and class confusions before retraining.",
};

function SessionNotes({ data }: { data: RecognitionReport }) {
  const { experiment, signals } = data.recommendation;
  return (
    <>
      <div className="analysis-advice">
        <h3>What to test next</h3>
        <p>{advice[experiment]}</p>
        <div className="analysis-signals">
          <span>
            <b>{signals.tracking}</b> Errors with tracking flags
          </span>
          <span>
            <b>{signals.boundaries}</b> Correctness changed after editing
          </span>
          <span>
            <b>{signals.classification}</b> Repeated wrong labels
          </span>
        </div>
        <p>
          Each pattern counts a prompt once across all signs and models. Only edits without tracking
          or clip issues contribute to the last two counts. Patterns can overlap and don’t establish
          a cause.
        </p>
      </div>
      <details>
        <summary>False activations and timing for the full session</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Control results">
          <table aria-label="False activations">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">At rest ({data.idleMs / 1000} s)</th>
                <th scope="col">Moving ({data.movementMs / 1000} s)</th>
              </tr>
            </thead>
            <tbody>
              {data.models.map((m) => (
                <tr key={m.modelId}>
                  <th scope="row">{modelNames[m.modelId]}</th>
                  <td>{data.idleMs ? m.idle : "–"}</td>
                  <td>{data.movementMs ? m.movement : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          All visible guesses during no-sign checks count. Manually rescored controls are excluded.
        </p>
        <p>
          {data.frames.processed} frames processed · {data.frames.dropped ?? "Unknown"} dropped ·{" "}
          {data.frames.pending} pending ·{" "}
          {data.finalizationToPresentationMs.p95 === null
            ? "No display timing"
            : Math.round(data.finalizationToPresentationMs.p95) +
              " ms p95 from finalization to display"}
        </p>
      </details>
    </>
  );
}

function Results({ data }: { data: RecognitionReport }) {
  const [sign, setSign] = useState("all");
  const rows = data.models.map((m) => ({
    name: modelNames[m.modelId],
    row: m.bySign.find((s) => s.gesture === sign) ?? m.overall,
  }));
  // All models share one set of eligible prompts, windows and tracking flags.
  const common = rows[0]!.row;
  return (
    <>
      <div className="row">
        <h2>Error Analysis</h2>
        <button onClick={() => downloadSummary(data)}>Download analysis</button>
      </div>
      <p>
        See which guesses changed when you adjusted the start and end of a sign. The download
        includes totals and timing for all signs, without hand coordinates or individual attempts.
      </p>
      <div className="row analysis-filter">
        <label>
          Show
          <select
            aria-label="Filter analysis by sign"
            value={sign}
            onChange={(e) => setSign(e.target.value)}
          >
            <option value="all">All signs</option>
            {gestures.map((g) => (
              <option key={g} value={g}>
                {prompts[g][0]}
              </option>
            ))}
          </select>
        </label>
        <span role="status">
          {common.pairs} of {common.attempts} {common.attempts === 1 ? "prompt" : "prompts"} paired
          · {common.excluded} excluded
        </span>
      </div>
      {common.pairs ? (
        <>
          <div className="analysis-models">
            {rows.map(({ name, row }) => (
              <PairCard key={name} name={name} row={row} />
            ))}
          </div>
          <p>
            Both scores use the same prompts. Reviewed accuracy uses your first blind selection.
            Unchanged means the prediction stayed correct or stayed incorrect.
          </p>
        </>
      ) : (
        <p className="analysis-empty">
          {common.attempts
            ? "No eligible pairs. Enable “Hide predictions until review” before the test and choose “Save and compare” before revealing a sign."
            : "No completed prompts for this sign."}
        </p>
      )}
      <details>
        <summary>All prompt outcomes and exclusions</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="All prompt outcomes">
          <table aria-label="Automatic outcomes">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Prompts</th>
                <th scope="col">Correct</th>
                <th scope="col">Wrong</th>
                <th scope="col">Missed</th>
                <th scope="col">Extra</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ name, row }) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{row.attempts}</td>
                  <td>{row.correct}</td>
                  <td>{row.wrong}</td>
                  <td>{row.missed}</td>
                  <td>{row.extra}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          <strong>Excluded prompts ({common.excluded})</strong>{" "}
          {reasons(common.exclusions, exclusions)}
        </p>
        <p>
          <strong>Invalid automatic clips ({common.invalidClips})</strong>{" "}
          {reasons(common.invalidReasons, invalid)}
        </p>
        <p>
          <strong>Exploratory edits</strong> {common.exploratory} prompts. These edits never replace
          a first blind score.
        </p>
      </details>
      <details>
        <summary>Tracking and prediction changes</summary>
        <p>
          <strong>Tracking flags ({common.tracking.flagged} prompts)</strong>{" "}
          {reasons(common.tracking, tracking)}
        </p>
        <p>A prompt may have more than one flag. Only recorded prompts can be checked.</p>
        {common.pairs > 0 && (
          <>
            <div
              className="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Patterns on paired signs"
            >
              <table aria-label="Error patterns">
                <thead>
                  <tr>
                    <th scope="col">Model</th>
                    <th scope="col">Boundary sensitive</th>
                    <th scope="col">Same wrong label</th>
                    <th scope="col">Ambiguous</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ name, row }) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{row.boundarySensitive}</td>
                      <td>{row.persistentWrong}</td>
                      <td>{row.ambiguous}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Boundary sensitive means a clean clip switched between right and wrong after an edit.
              The first two columns require two predictions and different ranges. Tracking concerns,
              conflicting errors and failed unchanged replays are inconclusive.
            </p>
          </>
        )}
      </details>
      <SessionNotes data={data} />
    </>
  );
}

export function RecognitionAnalysis({
  report,
  prompts: completed,
  attempts,
  entries,
}: {
  report: AccuracyReport;
  prompts: readonly CompletedPrompt[];
  attempts: readonly ReviewAttempt[];
  entries: ReadonlyMap<number, ReviewEntry>;
}) {
  const data = useMemo(() => {
    try {
      return analyzeSession(report, completed, attempts, entries);
    } catch {
      // Inconsistent prompt ledgers must never replace or disable the live scorecard.
      return null;
    }
  }, [report, completed, attempts, entries]);
  return (
    <section className="panel analysis" aria-label="Error Analysis">
      {data ? (
        <Results data={data} />
      ) : (
        <p role="alert">
          The prompt records don’t match the scorecard. Paired analysis is unavailable for this
          session.
        </p>
      )}
    </section>
  );
}
