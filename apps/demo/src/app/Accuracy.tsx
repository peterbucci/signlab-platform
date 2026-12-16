import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useState } from "react";

import { DiagnosticCapture } from "../accuracy/diagnosticCapture";
import {
  actionMs,
  finishMs,
  GuidedTest,
  planTest,
  prepareMs,
  type AccuracyReport,
  type CompletedPrompt,
  type Cue,
  type FirstPredictions,
} from "../accuracy/guidedTest";
import { installedModels } from "../modelBundle/comparisonModels";
import { AccuracySummary } from "./AccuracySummary";
import { AttemptReview } from "./AttemptReview";
import { HandMark, Icon } from "./Icons";
import { ModelPredictions } from "./ModelPredictions";
import { RecognitionAnalysis } from "./RecognitionAnalysis";
import { prompts } from "./prompts";
import { useBoundaryReviews, type BoundaryReviews } from "./useBoundaryReviews";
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
  reviews,
  onFinish,
}: {
  capture: DiagnosticCapture;
  reviews: BoundaryReviews;
  onFinish: (report: AccuracyReport, completed: CompletedPrompt[]) => void;
}) {
  const test = useMemo(() => new GuidedTest(installedModels), []);
  const [automatic, setAutomatic] = useState(true);
  const [reviewEnabled, setReviewEnabled] = useState(false);
  const [plan, setPlan] = useState<Cue[]>([]);
  const [first, setFirst] = useState<FirstPredictions>();
  const [{ index, phase }, setPosition] = useState<Position>({ index: 0, phase: "preparing" });
  const { videoRef, ...demo } = useLiveDemo({
    compareInitially: true,
    timing: test,
    observer: test.observer,
    createInferenceClient: reviews.inference.createInferenceClient,
  });
  const { camera, snapshot, stop } = demo;
  const cue = plan[index];
  const running = cue !== undefined;
  const diagnostics = reviews.blinded || reviewEnabled || (!running && !automatic);
  const setupHint = automatic ? "About 6 minutes" : "Self-paced review";
  const reviewStatus = diagnostics ? "Gesture review on" : "Scores only";
  const paused = phase === "paused";
  const reviewing = paused && capture.attempts.length > 0;
  const completed = index + Number(paused || phase === "settling");
  const last = index + 1 === plan.length;
  const active = camera.status === "active";
  const waiting = camera.status === "requesting";
  const ready = active && !!snapshot?.diagnostics?.processedFrames;
  const result = snapshot?.stableResult;
  const finish = useCallback(() => {
    const report = test.finish();
    if (capture.attempts.length) reviews.inference.retain();
    stop();
    onFinish(report, capture.attempts.length ? test.completedPrompts() : []);
  }, [test, stop, onFinish, capture, reviews.inference]);

  useLayoutEffect(() => {
    if (result) test.commit(result);
  }, [test, result]);

  // Read the latest pacing choice at the deadline. Changing it mid-gesture
  // must not reschedule a timer or reopen the current scoring window.
  const onDeadline = useEffectEvent(() => {
    if (phase === "preparing") {
      setPosition({ index, phase: "active" });
      return;
    }
    if (phase === "active") {
      test.close();
      setPosition(
        automatic && !last
          ? { index: index + 1, phase: "preparing" }
          : { index, phase: "settling" },
      );
      return;
    }
    if (!automatic) {
      test.pause();
      setPosition({ index, phase: "paused" });
    } else if (last) finish();
    else setPosition({ index: index + 1, phase: "preparing" });
  });

  // Open the scoring interval when its instruction reaches the DOM. If the camera stops,
  // discard the interrupted window rather than marking an unseen prompt as a miss.
  useLayoutEffect(() => {
    if (!cue) return;
    if (!active) {
      const id = setTimeout(finish, 0);
      return () => clearTimeout(id);
    }
    if (phase === "paused") return;
    if (phase === "preparing" && (index === 0 || test.paused)) {
      // The setup and review controls can be a screen below the preview on phones.
      const video = videoRef?.current;
      if (video && video.getBoundingClientRect().top < 0) video.scrollIntoView({ block: "start" });
      if (test.paused) test.resume(diagnostics ? capture : undefined);
    }
    if (phase === "active") test.open(cue);
    const delay = phase === "preparing" ? prepareMs : phase === "active" ? actionMs : finishMs;
    const id = setTimeout(() => onDeadline(), delay);
    return () => clearTimeout(id);
  }, [test, cue, index, phase, active, finish, diagnostics, capture, videoRef]);

  function advance() {
    setPosition({ index: index + 1, phase: "preparing" });
  }

  return (
    <main className="wrap with-models accuracy">
      <div className="heading">
        <div>
          <h1>Guided Recognition Test</h1>
          <p className="intro">
            50 signs · 10 no-sign checks · {running ? reviewStatus : setupHint}
          </p>
        </div>
        <span className="mode ready">
          <Icon name="lock" />
          Local only
        </span>
      </div>
      <div className={reviewing ? "workspace paused" : "workspace"}>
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
              {!(paused && last) && (
                <label className="compare-toggle live-pacing">
                  <input
                    type="checkbox"
                    checked={automatic}
                    aria-description={
                      paused
                        ? "Start the next prompt now and continue automatically."
                        : "Uncheck to pause after this prompt."
                    }
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setAutomatic(checked);
                      if (paused && checked) advance();
                    }}
                  />
                  Advance automatically
                </label>
              )}
              {paused ? (
                <div className="pause-controls">
                  <p role="status">
                    <strong>{instruction(cue)[0]}</strong> · Recognition paused
                  </p>
                  {!reviewing && !last && (
                    <div className="diagnostic-opt-in">
                      <label className="compare-toggle">
                        <input
                          type="checkbox"
                          aria-describedby="remaining-help"
                          checked={reviewEnabled}
                          onChange={(event) => setReviewEnabled(event.currentTarget.checked)}
                        />
                        Review remaining prompts
                      </label>
                      <p id="remaining-help">
                        Keep hand coordinates in this tab starting with the next prompt. Earlier
                        prompts have scores only.
                      </p>
                    </div>
                  )}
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
              <h2>Test the models with your camera</h2>
              <ol>
                <li>
                  Select <b>Start camera</b>. Keep one hand and your upper body in view, then choose{" "}
                  <b>Begin test</b>.
                </li>
                <li>
                  Wait for <b>Sign now</b>. Sign once within four seconds, then return to rest.
                </li>
                <li>
                  Follow the no-sign prompts to see if the models guess when you aren’t signing.
                </li>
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
                    ? "Uncheck to pause and keep hand coordinates for review. You can change pace during the test."
                    : "Review any completed attempt, then choose Continue for the next prompt."}
                </p>
                <label className="compare-toggle">
                  <input
                    type="checkbox"
                    aria-describedby="diagnostics-help"
                    checked={diagnostics}
                    disabled={!automatic || reviews.blinded}
                    onChange={(event) => setReviewEnabled(event.currentTarget.checked)}
                  />
                  Review gestures after the test
                </label>
                <p id="diagnostics-help">
                  {reviews.blinded
                    ? "Included with blind review."
                    : automatic
                      ? "Optional."
                      : "Included with manual review."}{" "}
                  Keep hand coordinates in this tab for review. To test saved movements again later,
                  download the diagnostics before you leave.
                </p>
                <label className="compare-toggle">
                  <input
                    type="checkbox"
                    aria-describedby="blind-help"
                    checked={reviews.blinded}
                    onChange={(event) => reviews.setBlinded(event.currentTarget.checked)}
                  />
                  Hide predictions until review
                </label>
                <p id="blind-help">
                  Mark the start and end of each sign before seeing the models’ guesses. This
                  enables gesture review.
                </p>
              </div>
              <button
                className="primary"
                disabled={!ready}
                onClick={() => {
                  setReviewEnabled(diagnostics);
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
          {running && reviews.blinded ? (
            <section className="panel">
              <h2>Blind review</h2>
              <p className="tip">
                Predictions stay hidden until you save a range or reveal an attempt.
              </p>
            </section>
          ) : (
            <ModelPredictions
              result={running ? result : null}
              cue={cue}
              phase={running ? phase : "setup"}
              first={first?.index === index ? first.labels : {}}
            />
          )}
        </aside>
        {reviewing && <AttemptReview attempts={capture.attempts} reviews={reviews} />}
      </div>
    </main>
  );
}

export function Accuracy() {
  const capture = useMemo(() => new DiagnosticCapture(installedModels), []);
  const reviews = useBoundaryReviews();
  const { clear, inference } = reviews;
  const [report, setReport] = useState<AccuracyReport | null>(null);
  const [completed, setCompleted] = useState<CompletedPrompt[]>([]);
  const reviewing = completed.length > 0;
  const concealed = reviewing && capture.attempts.some((item) => reviews.hidden(item.number));
  const finish = useCallback((result: AccuracyReport, prompts: CompletedPrompt[]) => {
    setCompleted(prompts);
    setReport(result);
  }, []);
  const discard = useCallback(() => {
    clear();
    capture.clear();
    setCompleted([]);
  }, [capture, clear]);
  useLayoutEffect(() => {
    window.addEventListener("pagehide", discard);
    return () => {
      window.removeEventListener("pagehide", discard);
      inference.dispose();
      capture.clear();
    };
  }, [capture, discard, inference]);
  return report ? (
    <AccuracySummary
      report={report}
      reveal={concealed ? () => reviews.setBlinded(false) : undefined}
      restart={() => {
        discard();
        setReport(null);
      }}
    >
      {reviewing && !concealed && (
        <RecognitionAnalysis
          report={report}
          prompts={completed}
          attempts={capture.attempts}
          entries={reviews.entries}
        />
      )}
      {reviewing && (
        <AttemptReview
          attempts={capture.attempts}
          report={report}
          discard={discard}
          reviews={reviews}
        />
      )}
    </AccuracySummary>
  ) : (
    <TestSession onFinish={finish} capture={capture} reviews={reviews} />
  );
}
