import { useState } from "react";

import policy from "../../resources/desktop-detection-v1.json";
import {
  visibleGuesses,
  type ReviewAttempt,
  type ReviewFrame,
  type ReviewPrediction,
} from "../accuracy/attemptReview";
import { diagnosticExport } from "../accuracy/diagnosticExport";
import type { AccuracyReport } from "../accuracy/guidedTest";
import { installedModels, modelNames } from "../modelBundle/comparisonModels";
import { prompts } from "./prompts";
import "./attemptReview.css";

function attemptLabel(attempt: ReviewAttempt) {
  const { cue } = attempt;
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

const fingers = ["Thumb", "Index", "Middle", "Ring", "Little"];
const bones = [
  [0, 5, 9, 13, 17, 0],
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function Hand({ xyz }: { xyz: Float32Array | null }) {
  if (!xyz) return <div className="review-hand">No hand in view</div>;
  // Mirror the drawing like the camera preview. The coordinates below remain in tracker space.
  const points = Array.from({ length: 21 }, (_, i) => ({
    x: (1 - xyz[3 * i]!) * 640,
    y: xyz[3 * i + 1]! * 480,
  }));
  return (
    <svg
      className="review-hand"
      role="img"
      aria-label="Mirrored hand with 21 tracked points"
      viewBox="0 0 640 480"
    >
      {bones.map((chain, i) => (
        <polyline
          key={i}
          fill="none"
          stroke="#9c96fe"
          strokeWidth="5"
          points={chain.map((n) => points[n]!.x + "," + points[n]!.y).join(" ")}
        />
      ))}
      {points.map(({ x, y }, i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          fill={i % 4 === 0 ? "#6aefc9" : "white"}
          r={i % 4 === 0 ? 7 : 5}
        />
      ))}
    </svg>
  );
}

function Coordinates({ xyz }: { xyz: Float32Array | null }) {
  return (
    <details>
      <summary>Hand landmarks · 21 points</summary>
      {xyz ? (
        <>
          <p className="tip">
            Normalized coordinates before mirroring. Depth is relative to the wrist.
          </p>
          <div className="table-scroll" role="region" aria-label="Coordinates" tabIndex={0}>
            <table aria-label="Hand landmarks">
              <thead>
                <tr>
                  <th>Point</th>
                  <th>X</th>
                  <th>Y</th>
                  <th>Z</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 21 }, (_, i) => (
                  <tr key={i}>
                    <th scope="row">
                      {i} ·{" "}
                      {!i
                        ? "Wrist"
                        : fingers[Math.floor((i - 1) / 4)] + (i % 4 === 0 ? " tip" : "")}
                    </th>
                    {[0, 1, 2].map((axis) => (
                      <td key={axis}>{xyz[i * 3 + axis]!.toFixed(5)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="tip">No coordinates for this frame.</p>
      )}
    </details>
  );
}

function MotionPlot({ frames, index }: { frames: readonly ReviewFrame[]; index: number }) {
  const start = policy.motion_start_thresh;
  const stop = policy.motion_end_thresh;
  const peak = Math.max(start, ...frames.map((f) => f.motion ?? 0));
  const x = (i: number) => (frames.length === 1 ? 500 : (1000 * i) / (frames.length - 1));
  const y = (n: number) => 84 - (68 * n) / peak;
  // Break the trace wherever motion was unavailable instead of drawing a line across hand loss.
  const path = frames
    .map(({ motion }, i) =>
      motion === null
        ? ""
        : (i === 0 || frames[i - 1]!.motion === null ? "M" : "L") + x(i) + " " + y(motion),
    )
    .join(" ");
  return (
    <>
      <div className="review-legend">
        <strong>Motion</strong>
        <span>Start ≥ {start}</span>
        <span>Settle ≤ {stop}</span>
        <span>Retained</span>
        <span>Event</span>
      </div>
      <svg
        aria-hidden="true"
        className="review-chart"
        viewBox="0 0 1000 90"
        preserveAspectRatio="none"
      >
        {frames.map(
          (frame, i) =>
            frame.retained && (
              <rect
                key={i}
                x={x(i - 0.5)}
                width={1000 / Math.max(1, frames.length - 1) + 0.5}
                height="90"
                fill="#dedbff"
              />
            ),
        )}
        <path d={`M0 ${y(start)} H1000`} stroke="#08765d" strokeDasharray="7 4" strokeWidth={1.5} />
        <path d={`M0 ${y(stop)} H1000`} stroke="#ad6408" strokeDasharray="2 4" strokeWidth={1.5} />
        <path
          d={path}
          stroke="var(--purple)"
          fill="none"
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
        />
        {frames.map(
          (frame, i) =>
            frame.markers.length > 0 && (
              <path
                key={i}
                d={`M${x(i)} 0 v10`}
                stroke="#a32e60"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
              >
                <title>
                  Frame {frame.seq} · {frame.markers.join(" · ")}
                </title>
              </path>
            ),
        )}
        <path
          d={`M${x(index)} 0 v90`}
          stroke="#191e34"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </>
  );
}

function FrameInspector({ attempt }: { attempt: ReviewAttempt }) {
  const { frames, first, last } = attempt;
  const [index, setIndex] = useState(() => {
    const start = frames.findIndex((f) => f.seq >= first && f.seq <= last && f.retained);
    return start >= 0
      ? start
      : Math.max(
          0,
          frames.findIndex((f) => f.seq >= first),
        );
  });
  const frame = frames[index];
  if (!frame) return <p className="tip">No processed frames available.</p>;
  const { seq, timeUs, gapUs, motion, retained, markers, xyz } = frame;
  const phase = seq < first ? "Before prompt" : seq > last ? "After prompt" : "During prompt";
  const state = frame.cooldown ? "cooldown" : frame.state;
  return (
    <div className="review-inspector">
      <Hand xyz={xyz} />
      <div>
        <div className="row">
          <strong>
            Frame {seq} · {phase}
          </strong>
          <span className="phase">
            {xyz ? "Hand visible" : "No hand"} · {state}
          </span>
        </div>
        <dl>
          <div>
            <dt>Source time</dt>
            <dd>{(timeUs / 1000).toFixed(1)} ms</dd>
          </div>
          <div>
            <dt>Frame gap</dt>
            <dd>{gapUs === null ? "—" : (gapUs / 1000).toFixed(1) + " ms"}</dd>
          </div>
          <div>
            <dt>Motion</dt>
            <dd>{motion?.toFixed(6) ?? "—"}</dd>
          </div>
          <div>
            <dt>Retained</dt>
            <dd>{retained ? "Yes" : "No"}</dd>
          </div>
        </dl>
        <MotionPlot frames={frames} index={index} />
        <input
          type="range"
          aria-label="Review frame"
          value={index}
          min={0}
          max={frames.length - 1}
          aria-valuetext={`Frame ${seq}, ${phase}, ${state}, ${xyz ? "hand visible" : "no hand"}. ${markers.join(", ")}`}
          onChange={(e) => setIndex(e.currentTarget.valueAsNumber)}
        />
        <div className="review-navigation">
          <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
            Previous frame
          </button>
          <button disabled={index === frames.length - 1} onClick={() => setIndex(index + 1)}>
            Next frame
          </button>
          <select
            aria-label="Jump to event"
            onChange={(e) => setIndex(Number(e.target.value))}
            value={markers.length ? index : ""}
          >
            <option value="" disabled>
              Jump to event
            </option>
            {frames.map(
              (f, i) =>
                f.markers.length > 0 && (
                  <option key={i} value={i}>
                    {f.seq} · {f.markers.join(" · ")}
                  </option>
                ),
            )}
          </select>
        </div>
      </div>
      <Coordinates xyz={xyz} />
    </div>
  );
}

function Clips({ attempt }: { attempt: ReviewAttempt }) {
  const { clips, cue } = attempt;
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
}: {
  attempts: readonly ReviewAttempt[];
  discard?: () => void;
  report?: AccuracyReport;
}) {
  const [selected, setSelected] = useState(discard ? 0 : Math.max(0, attempts.length - 1));
  const attempt = attempts[selected];
  return (
    <section className="panel review" aria-label="Attempt review">
      <div className="row">
        <h2>Attempt review</h2>
        {discard && (
          <div className="review-navigation">
            {attempt && (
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
          <p className="tip">
            {discard && "Download diagnostics for all recorded attempts or save just one below. "}
            The private JSON includes hand coordinates and predictions. The app saves no video and
            uploads nothing.
          </p>
          <div className="review-attempts row">
            <label className="model-picker">
              Attempt
              <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                {attempts.map((item, i) => (
                  <option key={i} value={i}>
                    {item.number} · {attemptLabel(item)}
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
              <button onClick={() => download(attempts, selected)}>Download attempt</button>
            </div>
          </div>
          {attempt.truncated && (
            <p className="tip">The review buffer reached its limit. Some frames are missing.</p>
          )}
          {attempt.issues.length > 0 && <p className="tip">{attempt.issues.join(" · ")}</p>}
          <FrameInspector key={selected} attempt={attempt} />
          <Clips attempt={attempt} />
        </>
      ) : (
        <p className="tip">No completed attempts to review.</p>
      )}
    </section>
  );
}
