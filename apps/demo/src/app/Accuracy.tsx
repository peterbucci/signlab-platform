import { useCallback, useLayoutEffect, useMemo, useState } from "react";

import { DiagnosticCapture } from "../accuracy/diagnosticCapture";
import {
  actionMs,
  finishMs,
  GuidedTest,
  planTest,
  prepareMs,
  type AccuracyReport,
  type Cue,
  type FirstPredictions,
} from "../accuracy/guidedTest";
import { installedModels } from "../modelBundle/comparisonModels";
import { AccuracySummary } from "./AccuracySummary";
import { AttemptReview } from "./AttemptReview";
import { HandMark, Icon } from "./Icons";
import { ModelPredictions } from "./ModelPredictions";
import { prompts } from "./prompts";
import { useLiveDemo } from "./useLiveDemo";

function instruction(cue: Cue): readonly [string, string] {
  return cue === "idle"
    ? ["Stay still", "Rest without signing. Keep your hand in its usual resting position."]
    : cue === "movement"
      ? ["Move naturally", "Adjust your sleeve or reach for something without signing."]
      : prompts[cue];
}

function Instructions({ cue, active }: { cue: Cue; active: boolean }) {
  const control = cue === "idle" || cue === "movement";
  const [title, tip] = instruction(cue);
  return (
    <div className={active ? "cue go" : "cue"} role="status">
      <b data-testid="cue">{!active ? "Get ready" : control ? "No sign" : "Sign now"}</b>
      <strong data-testid="prompt">{title}</strong>
      <p>{tip}</p>
      <div
        className="clock"
        key={active ? "go" : "wait"}
        style={{ animationDuration: (active ? actionMs : prepareMs) + "ms" }}
      />
    </div>
  );
}

interface Position {
  index: number;
  phase: "preparing" | "active" | "settling" | "paused";
}

function TestSession({
  capture,
  onFinish,
}: {
  capture: DiagnosticCapture;
  onFinish: (report: AccuracyReport) => void;
}) {
  const test = useMemo(() => new GuidedTest(installedModels), []);
  const [automatic, setAutomatic] = useState(true);
  const [reviewAfter, setReviewAfter] = useState(false);
  const diagnostics = !automatic || reviewAfter;
  const [plan, setPlan] = useState<Cue[]>([]);
  const [first, setFirst] = useState<FirstPredictions>();
  const [{ index, phase }, setPosition] = useState<Position>({ index: 0, phase: "preparing" });
  const { videoRef, ...demo } = useLiveDemo({
    compareInitially: true,
    timing: test,
    observer: test.observer,
  });
  const { camera, snapshot, stop } = demo;
  const cue = plan[index];
  const running = cue !== undefined;
  const paused = phase === "paused";
  const completed = index + Number(paused || phase === "settling");
  const last = index + 1 === plan.length;
  const active = camera.status === "active";
  const waiting = camera.status === "requesting";
  const ready = active && !!snapshot?.diagnostics?.processedFrames;
  const result = snapshot?.stableResult;
  const finish = useCallback(() => {
    stop();
    onFinish(test.finish());
  }, [test, stop, onFinish]);

  useLayoutEffect(() => {
    if (result) test.commit(result);
  }, [test, result]);

  // On a phone the setup and review controls can be a full screen below
  // the preview. Bring it back into view before the next timed prompt.
  useLayoutEffect(() => {
    if (!running || phase !== "preparing" || (automatic && index > 0)) return;
    const video = videoRef?.current;
    if (video && video.getBoundingClientRect().top < 0) video.scrollIntoView({ block: "start" });
  }, [automatic, index, phase, running, videoRef]);

  // Open the scoring interval when its instruction reaches the DOM. If the camera stops,
  // discard the interrupted window rather than marking an unseen prompt as a miss.
  useLayoutEffect(() => {
    if (!cue) return;
    if (!active) {
      const id = setTimeout(finish, 0);
      return () => clearTimeout(id);
    }
    if (phase === "paused") return;
    if (phase === "active") test.open(cue);
    const delay = phase === "preparing" ? prepareMs : phase === "active" ? actionMs : finishMs;
    const id = setTimeout(() => {
      if (phase === "preparing") setPosition({ index, phase: "active" });
      else if (phase === "active") {
        test.close();
        setPosition(
          automatic && !last
            ? { index: index + 1, phase: "preparing" }
            : { index, phase: "settling" },
        );
      } else if (automatic) finish();
      else {
        test.pause();
        setPosition({ index, phase: "paused" });
      }
    }, delay);
    return () => clearTimeout(id);
  }, [test, cue, index, phase, active, automatic, last, finish]);

  function advance() {
    test.resume();
    setPosition({ index: index + 1, phase: "preparing" });
  }

  return (
    <main className="wrap with-models accuracy">
      <div className="heading">
        <div>
          <h1>Accuracy test</h1>
          <p className="intro">
            50 signs · 10 no-sign checks · {automatic ? "About 6 minutes" : "Self-paced review"}
          </p>
        </div>
        <span className="mode ready">
          <Icon name="lock" />
          Local only
        </span>
      </div>
      <div className={paused ? "workspace paused" : "workspace"}>
        <section aria-label="Camera" className="camera">
          <div className="view">
            <video
              ref={videoRef}
              aria-label="Camera preview"
              muted
              playsInline
              autoPlay
              hidden={!active}
              className="mirrored"
            />
            {!active && (
              <div className="placeholder">
                <HandMark />
                <h2>{waiting ? "Connecting camera" : "Camera is off"}</h2>
                {demo.retryAvailable ? (
                  <>
                    <p role="alert">
                      Recognition stopped. Check the local models and hand tracker.
                    </p>
                    <button onClick={demo.retrySetup}>Retry setup</button>
                  </>
                ) : (
                  <>
                    {camera.status !== "idle" && <p role="alert">{camera.message}</p>}
                    {!waiting && (
                      <button
                        className="primary"
                        disabled={!demo.canStart}
                        onClick={() => void demo.start()}
                      >
                        <Icon name="camera" />
                        Start camera
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {active && (
              <div className="toolbar">
                <span className="live indicator">
                  <i />
                  {paused
                    ? "Camera on"
                    : !ready
                      ? "Starting"
                      : snapshot?.diagnostics?.detectedHands
                        ? "Hand in view"
                        : "No hand in view"}
                </span>
                <span className="indicator">
                  {paused ? "Paused" : running ? "Test in progress" : "Preview"}
                </span>
              </div>
            )}
            {!paused && (active || waiting) && (
              <div className="controls">
                <button onClick={running ? finish : stop}>
                  <Icon name="stop" />
                  {running ? "End test" : "Stop camera"}
                </button>
              </div>
            )}
          </div>
          <div className="under">
            <span>
              <Icon name="lock" />
              {diagnostics
                ? "Review uses hand coordinates. No video is saved."
                : "No video or landmarks are saved."}
            </span>
          </div>
        </section>
        <aside aria-label="Test instructions">
          {running ? (
            <section className="panel">
              <div className="row">
                <h2>Round {Math.min(10, Math.floor(index / 6) + 1)} of 10</h2>
                <span className="phase">{completed - Math.floor(completed / 6)} / 50 signs</span>
              </div>
              <progress aria-label="Test progress" value={completed} max={plan.length} />
              {paused ? (
                <div className="pause-controls">
                  <p role="status">
                    <strong>{instruction(cue)[0]}</strong> · Recognition paused
                  </p>
                  <div className="row">
                    <button className="primary" onClick={last ? finish : advance}>
                      {last ? "View results" : "Continue"}
                    </button>
                    {!last && (
                      <button className="end-review" onClick={finish}>
                        End test
                      </button>
                    )}
                  </div>
                </div>
              ) : phase === "settling" ? (
                <p role="status">Finishing this prompt…</p>
              ) : (
                <Instructions active={phase === "active"} cue={cue} />
              )}
            </section>
          ) : (
            <section className="panel">
              <h2>How it works</h2>
              <ol>
                <li>Frame one hand and your upper body. Start from rest.</li>
                <li>
                  Wait for <b>Sign now</b>. Sign once within four seconds, then return to rest.
                </li>
                <li>Follow the no-sign prompt after each round to check for false activations.</li>
              </ol>
              <div className="diagnostic-opt-in">
                <label className="compare-toggle">
                  <input
                    type="checkbox"
                    aria-describedby="pacing-help"
                    checked={automatic}
                    onChange={(event) => setAutomatic(event.currentTarget.checked)}
                  />
                  Advance automatically
                </label>
                <p id="pacing-help">
                  {automatic
                    ? "Uncheck to pause after each prompt and keep hand coordinates for review."
                    : "Review any completed attempt, then choose Continue for the next prompt."}
                </p>
                <label className="compare-toggle">
                  <input
                    type="checkbox"
                    aria-describedby="diagnostics-help"
                    checked={diagnostics}
                    disabled={!automatic}
                    onChange={(event) => setReviewAfter(event.currentTarget.checked)}
                  />
                  Review gestures after the test
                </label>
                <p id="diagnostics-help">
                  {automatic ? "Optional." : "Included with manual review."} Hand coordinates stay
                  in this tab unless you download them. Leaving clears the review.
                </p>
              </div>
              <button
                className="primary"
                disabled={!ready}
                onClick={() => {
                  test.begin(diagnostics ? capture : undefined, setFirst);
                  setPlan(planTest());
                }}
              >
                Begin test
              </button>
              <p className="tip">
                Keep this tab visible. You can end early and review completed prompts.
              </p>
            </section>
          )}
          <ModelPredictions
            result={running ? result : null}
            cue={cue}
            phase={running ? phase : "setup"}
            first={first?.index === index ? first.labels : {}}
          />
        </aside>
        {paused && <AttemptReview attempts={capture.attempts} />}
      </div>
    </main>
  );
}

export function Accuracy() {
  const capture = useMemo(() => new DiagnosticCapture(installedModels), []);
  const [report, setReport] = useState<AccuracyReport | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const finish = useCallback(
    (result: AccuracyReport) => {
      setReviewing(capture.attempts.length > 0);
      setReport(result);
    },
    [capture],
  );
  const discard = useCallback(() => {
    capture.clear();
    setReviewing(false);
  }, [capture]);
  useLayoutEffect(() => {
    window.addEventListener("pagehide", discard);
    return () => {
      window.removeEventListener("pagehide", discard);
      capture.clear();
    };
  }, [capture, discard]);
  return report ? (
    <AccuracySummary
      report={report}
      restart={() => {
        discard();
        setReport(null);
      }}
    >
      {reviewing && <AttemptReview attempts={capture.attempts} discard={discard} />}
    </AccuracySummary>
  ) : (
    <TestSession onFinish={finish} capture={capture} />
  );
}
