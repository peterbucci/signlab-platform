import { useLayoutEffect, useMemo, useRef, useState } from "react";

import policy from "../../resources/desktop-detection-v1.json";
import type { ReviewAttempt, ReviewFrame } from "../accuracy/attemptReview";
import {
  initialBounds,
  promptBounds,
  selectInterval,
  type Bounds,
} from "../accuracy/boundarySelection";
import { reviewIdentity } from "../accuracy/reviewIdentity";
import { installedModels } from "../modelBundle/comparisonModels";
import { ClipComparison } from "./ClipComparison";
import { Hand } from "./Hand";
import type { BoundaryReviews } from "./useBoundaryReviews";

const fingers = ["Thumb", "Index", "Middle", "Ring", "Little"];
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
                  <th scope="col">Point</th>
                  <th scope="col">X</th>
                  <th scope="col">Y</th>
                  <th scope="col">Z</th>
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

function MotionPlot({
  frames,
  index,
  bounds,
  hidden,
}: {
  frames: readonly ReviewFrame[];
  index: number;
  bounds?: Bounds;
  hidden: boolean;
}) {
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
        {!hidden && (
          <>
            <span>Retained</span>
            <span className="event-key">Event</span>
          </>
        )}
        {bounds && <span className="range-key">Selection</span>}
      </div>
      <svg
        aria-hidden="true"
        className="review-chart"
        viewBox="0 0 1000 90"
        preserveAspectRatio="none"
      >
        {frames.map(
          (frame, i) =>
            !hidden &&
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
            !hidden &&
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
        {bounds && (
          <g stroke="#007478" strokeWidth="3">
            {bounds.end >= bounds.start && (
              <rect
                x={x(bounds.start)}
                width={x(bounds.end) - x(bounds.start)}
                height="90"
                fill="#008a871a"
                stroke="none"
              />
            )}
            <path
              d={`M${x(bounds.start)} 0 v90 h10 M${x(bounds.end)} 0 v90 h-10`}
              vectorEffect="non-scaling-stroke"
            />
          </g>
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

export function FrameInspector({
  attempt,
  reviews,
  hidden,
}: {
  attempt: ReviewAttempt;
  reviews?: BoundaryReviews;
  hidden: boolean;
}) {
  const { frames, first, last, number } = attempt;
  const entry = reviews?.entries.get(number);
  const original = useMemo(
    () => (hidden ? promptBounds(attempt) : initialBounds(attempt)),
    [attempt, hidden],
  );
  const [bounds, setBounds] = useState(entry?.latest?.bounds ?? original);
  const [index, setIndex] = useState(bounds.start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const selection = useMemo(() => selectInterval(attempt, bounds), [attempt, bounds]);

  function mark(edge: keyof Bounds) {
    if (busy) return;
    setBounds({ ...bounds, [edge]: index });
    setError(false);
  }

  function reset() {
    setBounds(original);
    setIndex(original.start);
    setError(false);
  }

  async function score() {
    if (!reviews || !selection.ok || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError(false);
    setBusy(true);
    try {
      const identity = reviewIdentity(attempt, installedModels);
      const predictions = await reviews.inference.predict(
        selection.replayFrames(),
        controller.signal,
      );
      if (!controller.signal.aborted) {
        reviews.update(number, {
          identity,
          bounds,
          predictions,
          count: selection.count,
          blinded: hidden,
        });
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const frame = frames[index];
  if (!frame) return <p className="tip">No processed frames available.</p>;
  const { seq, timeUs, gapUs, motion, retained, markers, xyz } = frame;
  const phase = seq < first ? "Before prompt" : seq > last ? "After prompt" : "During prompt";
  const state = hidden ? "" : frame.cooldown ? "cooldown" : frame.state;
  const start = frames[bounds.start]!;
  const end = frames[bounds.end]!;
  return (
    <>
      <div className="review-inspector">
        <Hand xyz={xyz} />
        <div>
          <div className="row">
            <strong>
              Frame {seq} · {phase}
            </strong>
            <span className="phase">
              {xyz ? "Hand visible" : "No hand"}
              {state && " · " + state}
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
            {!hidden && (
              <div>
                <dt>Retained</dt>
                <dd>{retained ? "Yes" : "No"}</dd>
              </div>
            )}
          </dl>
          <MotionPlot frames={frames} index={index} hidden={hidden} bounds={reviews && bounds} />
          <input
            type="range"
            aria-label="Review frame"
            value={index}
            min={0}
            max={frames.length - 1}
            aria-valuetext={`Frame ${seq}, ${phase}, ${xyz ? "hand visible" : "no hand"}. ${hidden ? "" : [state, ...markers].join(", ")}`}
            aria-keyshortcuts={reviews ? "I O" : undefined}
            onKeyDown={(event) => {
              if (!reviews || event.altKey || event.metaKey || event.ctrlKey) return;
              const key = event.key.toLowerCase();
              if (key === "i" || key === "o") {
                event.preventDefault();
                mark(key === "i" ? "start" : "end");
              }
            }}
            onChange={(e) => setIndex(e.currentTarget.valueAsNumber)}
          />
          <div className="review-navigation">
            <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
              Previous frame
            </button>
            <button disabled={index === frames.length - 1} onClick={() => setIndex(index + 1)}>
              Next frame
            </button>
            {!hidden && (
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
            )}
          </div>
        </div>
        {reviews && (
          <section className="boundary-editor" aria-label="Gesture boundaries">
            <div className="row">
              <strong>{hidden ? "Blind review" : "Edit range"}</strong>
              <span className="tip">
                On the slider, use the arrow keys to move and <kbd>I</kbd> / <kbd>O</kbd> to set
                start and end.
              </span>
            </div>
            <div className="marker-row">
              <div>
                <button disabled={busy} onClick={() => mark("start")}>
                  Set start
                </button>
                <span>
                  Frame {start.seq}
                  <small>{(start.timeUs / 1000).toFixed(1)} ms</small>
                </span>
              </div>
              <div>
                <button disabled={busy} onClick={() => mark("end")}>
                  Set end
                </button>
                <span>
                  Frame {end.seq}
                  <small>{(end.timeUs / 1000).toFixed(1)} ms</small>
                </span>
              </div>
              <button disabled={busy} onClick={reset}>
                Reset range
              </button>
            </div>
            <div className="row">
              <span role="status" className={!selection.ok || error ? "range-error" : undefined}>
                {error
                  ? "Scoring unavailable. Retry once the models are ready or start a new test if the session stopped."
                  : busy
                    ? "Scoring on this device…"
                    : selection.ok
                      ? selection.count +
                        " tracked frames · " +
                        ((end.timeUs - start.timeUs) / 1000).toFixed(1) +
                        " ms"
                      : selection.reason}
              </span>
              <div className="review-navigation">
                {entry?.latest && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      reviews.update(number);
                      reset();
                    }}
                  >
                    Discard review
                  </button>
                )}
                <button
                  className="score-range"
                  disabled={!selection.ok || busy}
                  onClick={() => void score()}
                >
                  {hidden ? "Save and compare" : "Rescore selection"}
                </button>
              </div>
            </div>
          </section>
        )}
        <Coordinates xyz={xyz} />
      </div>
      {entry?.latest && (
        <ClipComparison
          attempt={attempt}
          review={entry.latest}
          first={entry.first !== entry.latest ? entry.first : undefined}
        />
      )}
    </>
  );
}
