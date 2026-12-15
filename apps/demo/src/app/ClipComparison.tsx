import { useEffect, useState } from "react";

import type {
  ReviewAttempt,
  ReviewClip,
  ReviewFrame,
  ReviewPrediction,
} from "../accuracy/attemptReview";
import type { ScoredReview } from "../accuracy/boundaryReview";
import { automaticBounds, type Bounds } from "../accuracy/boundarySelection";
import type { Cue } from "../accuracy/guidedTest";
import { modelNames } from "../modelBundle/comparisonModels";
import { Hand } from "./Hand";
import { prompts } from "./prompts";
import "./clipComparison.css";

function Clip({
  title,
  bounds,
  count,
  index,
  frames,
}: {
  title: string;
  bounds?: Bounds;
  count?: number;
  index: number;
  frames: readonly ReviewFrame[];
}) {
  const start = bounds && frames[bounds.start];
  const end = bounds && frames[bounds.end];
  const outside = !bounds
    ? count
      ? "Incomplete automatic clip"
      : "No automatic clip"
    : index < bounds.start
      ? "Before start"
      : index > bounds.end
        ? "After end"
        : null;
  return (
    <figure>
      <figcaption>
        <strong>{title}</strong>
        {start && end && (
          <span>
            Frames {start.seq}–{end.seq}
          </span>
        )}
      </figcaption>
      {outside ? <div className="review-hand">{outside}</div> : <Hand xyz={frames[index]!.xyz} />}
      {start && end && (
        <p>
          {count} samples · {(start.timeUs / 1000).toFixed(1)}–{(end.timeUs / 1000).toFixed(1)} ms
        </p>
      )}
    </figure>
  );
}

// Use one playhead on the captured source timeline. Blank the shorter clip outside its
// own boundaries so a late start or early cutoff stays visible during comparison.
function Playback({
  frames,
  automatic,
  original,
  review,
}: {
  frames: readonly ReviewFrame[];
  automatic?: ReviewClip;
  original?: Bounds;
  review: ScoredReview;
}) {
  const { start, end } = review.bounds;
  const min = Math.min(original?.start ?? start, start);
  const max = Math.max(original?.end ?? end, end);
  const [index, setIndex] = useState(min);
  const [playing, setPlaying] = useState(false);
  const frame = frames[index]!;
  const position = `Frame ${frame.seq} · ${(frame.timeUs / 1000).toFixed(1)} ms`;

  useEffect(() => {
    if (!playing || index >= max) return;
    const delay = (frames[index + 1]!.timeUs - frame.timeUs) / 1000;
    const timer = setTimeout(() => {
      setIndex(index + 1);
      if (index + 1 === max) setPlaying(false);
    }, delay);
    return () => clearTimeout(timer);
  }, [playing, index, max, frame, frames]);

  return (
    <>
      <div className="clip-pair">
        <Clip
          title="Automatic"
          bounds={original}
          count={automatic?.count}
          frames={frames}
          index={index}
        />
        <Clip
          title="Reviewed"
          bounds={review.bounds}
          count={review.count}
          frames={frames}
          index={index}
        />
      </div>
      <div className="clip-controls">
        <button
          type="button"
          aria-label={playing ? "Pause comparison" : "Play comparison"}
          onClick={() => {
            if (index === max) setIndex(min);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          aria-label="Compare frames"
          aria-valuetext={position}
          min={min}
          max={max}
          value={index}
          onChange={(e) => {
            setPlaying(false);
            setIndex(e.currentTarget.valueAsNumber);
          }}
        />
        <span>{position}</span>
      </div>
    </>
  );
}

function Prediction({
  cue,
  result,
  automatic = false,
}: {
  cue: Cue;
  result?: Pick<ReviewPrediction, "label" | "score">;
  automatic?: boolean;
}) {
  const control = cue === "idle" || cue === "movement";
  if (!result) return <td>Unavailable</td>;
  if (!result.label) return <td>No label</td>;
  const outcome = control
    ? automatic
      ? "False activation"
      : "Forced label"
    : result.label === cue
      ? "Match"
      : "Wrong";
  return (
    <td>
      <strong>{prompts[result.label][0]}</strong>
      {result.score !== null && " " + (result.score * 100).toFixed(1) + "%"}
      <span className={control ? "" : result.label === cue ? "clip-match" : "clip-wrong"}>
        {outcome}
      </span>
    </td>
  );
}

export function ClipComparison({
  attempt,
  review,
  first,
}: {
  attempt: ReviewAttempt;
  review: ScoredReview;
  first?: ScoredReview;
}) {
  const { cue, clips, frames } = attempt;
  const automatic = clips.find((c) => c.inPrompt && c.status === "presented");
  const locked = first?.bounds;
  const control = cue === "idle" || cue === "movement";
  return (
    <section className="clip-comparison" aria-label="Clip comparison">
      <div className="row">
        <h3>{review.blinded ? "First blind review" : "Exploratory edit"}</h3>
        <strong>{control ? "No sign expected" : "Expected " + prompts[cue][0]}</strong>
      </div>
      <p>
        {locked &&
          `First blind review saved at frames ${frames[locked.start]!.seq}–${frames[locked.end]!.seq}. `}
        {control
          ? "Manually scoring a no-sign window forces a label. It does not count as a live activation."
          : "Compare the first automatic result with your selection. Your original score stays unchanged."}
      </p>
      <Playback
        key={`${attempt.number}-${review.bounds.start}-${review.bounds.end}`}
        frames={frames}
        automatic={automatic}
        original={automaticBounds(attempt)}
        review={review}
      />
      <div className="table-scroll" role="region" tabIndex={0} aria-label="Clip scores">
        <table aria-label="Automatic and reviewed predictions">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Automatic</th>
              {first && <th scope="col">First blind review</th>}
              <th scope="col">{first ? "Exploratory" : "Reviewed"}</th>
            </tr>
          </thead>
          <tbody>
            {review.predictions.map((p) => (
              <tr key={p.modelId}>
                <th scope="row">{modelNames[p.modelId]}</th>
                {automatic ? (
                  <Prediction
                    cue={cue}
                    result={automatic.predictions.find((a) => a.modelId === p.modelId)}
                    automatic
                  />
                ) : (
                  <td>{control ? "Quiet" : "Missed"}</td>
                )}
                {first && (
                  <Prediction
                    cue={cue}
                    result={first.predictions.find((a) => a.modelId === p.modelId)}
                  />
                )}
                <Prediction cue={cue} result={p} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
