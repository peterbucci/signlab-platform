import { useState } from "react";

import {
  visibleGuesses,
  type ReviewAttempt,
  type ReviewPrediction,
} from "../accuracy/attemptReview";
import { diagnosticExport } from "../accuracy/diagnosticExport";
import type { AccuracyReport } from "../accuracy/guidedTest";
import { installedModels, modelNames } from "../modelBundle/comparisonModels";
import { FrameInspector } from "./FrameInspector";
import type { BoundaryReviews } from "./useBoundaryReviews";
import { prompts } from "./prompts";
import "./attemptReview.css";

function attemptLabel(attempt: ReviewAttempt, hidden = false) {
  const { cue } = attempt;
  if (hidden) {
    const name =
      cue === "idle" ? "Stay still" : cue === "movement" ? "Move naturally" : prompts[cue][0];
    return name + " · Hidden";
  }
  const guesses = visibleGuesses(attempt);
  if (cue === "idle" || cue === "movement") {
    return (
      (cue === "idle" ? "Stay still" : "Move naturally") +
      (guesses.length ? " · False activation" : " · Quiet")
    );
  }
  const sign = prompts[cue][0];
  if (!guesses.length) return sign + " · Missed";
  const ids = new Set(attempt.clips.flatMap((c) => c.predictions.map((p) => p.modelId)));
  const first = Array.from(ids, (id) => guesses.find((p) => p.modelId === id));
  const correct = first.filter((p) => p?.label === cue).length;
  const outcome = correct === ids.size ? "Correct" : correct ? "Mixed results" : "Wrong label";
  return (
    sign + " · " + outcome + (guesses.length > first.filter(Boolean).length ? " + extras" : "")
  );
}

function Clips({ attempt, inPromptOnly }: { attempt: ReviewAttempt; inPromptOnly: boolean }) {
  const { cue } = attempt;
  const clips = attempt.clips.filter((clip) => !inPromptOnly || clip.inPrompt);
  if (!clips.length) return <p className="tip">No finalized clip in this window.</p>;
  const guesses = visibleGuesses(attempt);
  function outcome(prediction: ReviewPrediction) {
    if (!guesses.includes(prediction)) return "";
    if (cue === "idle" || cue === "movement") return " · False activation";
    if (guesses.find((p) => p.modelId === prediction.modelId) !== prediction)
      return " · Extra prediction";
    return prediction.label === cue ? " · Correct" : " · Wrong label";
  }
  return (
    <>
      {clips.map((clip, i) => (
        <div className="review-clip" key={i}>
          <strong>
            Clip {i + 1} · Frames {clip.first}–{clip.last}
          </strong>
          <p>
            {clip.count} retained · Finalized at frame {clip.finalized} · {clip.status}
            {!clip.inPrompt && " · Started outside the prompt and excluded"}
          </p>
          {clip.predictions.map((prediction) => (
            <div className="row" key={prediction.modelId}>
              <span>{modelNames[prediction.modelId]}</span>
              <span>
                <b>
                  {prediction.label
                    ? prompts[prediction.label][0]
                    : prediction.reason.replaceAll("_", " ")}
                </b>
                {prediction.score !== null && " · " + (prediction.score * 100).toFixed(1) + "%"}
                {outcome(prediction)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

function download(attempts: readonly ReviewAttempt[], selected?: number, report?: AccuracyReport) {
  const data = diagnosticExport(attempts, installedModels, selected, report);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download =
    selected === undefined
      ? "signlab-diagnostics.json"
      : `signlab-attempt-${attempts[selected]!.number}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AttemptReview({
  attempts,
  discard,
  report,
  reviews,
}: {
  attempts: readonly ReviewAttempt[];
  discard?: () => void;
  report?: AccuracyReport;
  reviews?: BoundaryReviews;
}) {
  const [selected, setSelected] = useState(discard ? 0 : Math.max(0, attempts.length - 1));
  const attempt = attempts[selected];
  const hidden = !!attempt && !!reviews?.hidden(attempt.number);
  const pending = attempts.some((item) => reviews?.hidden(item.number));
  return (
    <section className="panel review" aria-label="Attempt review">
      <div className="row">
        <h2>Attempt review</h2>
        {discard && (
          <div className="review-navigation">
            {attempt && !pending && (
              <button onClick={() => download(attempts, undefined, report)}>
                Download diagnostics
              </button>
            )}
            <button onClick={discard}>Discard diagnostics</button>
          </div>
        )}
      </div>
      {attempt ? (
        <>
          {pending ? (
            <p className="tip">
              Save a range to compare it with the original prediction. Downloads are available once
              all results are visible.
            </p>
          ) : (
            <p className="tip">
              {discard && "Download diagnostics for all attempts or save one attempt below. "}
              Open the private JSON in Re-evaluate Saved Attempts to compare predictions for the
              same hand coordinates. The test saves no video and uploads nothing.
            </p>
          )}
          <div className="review-attempts row">
            <label className="model-picker">
              Attempt
              <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                {attempts.map((item, i) => (
                  <option key={i} value={i}>
                    {item.number} · {attemptLabel(item, reviews?.hidden(item.number))}
                  </option>
                ))}
              </select>
            </label>
            <div className="review-navigation">
              <button disabled={selected === 0} onClick={() => setSelected(selected - 1)}>
                Previous attempt
              </button>
              <button
                disabled={selected === attempts.length - 1}
                onClick={() => setSelected(selected + 1)}
              >
                Next attempt
              </button>
              {!pending && (
                <button onClick={() => download(attempts, selected)}>Download attempt</button>
              )}
            </div>
          </div>
          {attempt.truncated && (
            <p className="tip">The review buffer reached its limit. Some frames are missing.</p>
          )}
          {!hidden && attempt.issues.length > 0 && (
            <p className="tip">{attempt.issues.join(" · ")}</p>
          )}
          <FrameInspector
            key={attempt.number + "-" + hidden}
            attempt={attempt}
            reviews={reviews}
            hidden={hidden}
          />
          {hidden ? (
            <button onClick={() => reviews?.update(attempt.number)}>
              Reveal original without saving
            </button>
          ) : (
            <Clips attempt={attempt} inPromptOnly={pending} />
          )}
        </>
      ) : (
        <p className="tip">No completed attempts to review.</p>
      )}
    </section>
  );
}
