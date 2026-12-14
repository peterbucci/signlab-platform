import { useCallback, useLayoutEffect, useState } from "react";

import {
  actionMs,
  finishMs,
  GuidedTest,
  planTest,
  prepareMs,
  type AccuracyReport,
  type Cue,
} from "../accuracy/guidedTest";
import type { CandidateInferenceResult } from "../inference/candidateInferenceProtocol";
import { installedModels, modelNames } from "../modelBundle/comparisonModels";
import { AccuracySummary } from "./AccuracySummary";
import { HandMark, Icon } from "./Icons";
import { prompts } from "./prompts";
import { useLiveDemo } from "./useLiveDemo";

function Instructions({ cue, active }: { cue: Cue; active: boolean }) {
  const control = cue === "idle" || cue === "movement";
  const [title, tip] =
    cue === "idle"
      ? ["Stay still", "Rest without signing. Keep your hand in its usual resting position."]
      : cue === "movement"
        ? ["Move naturally", "Adjust your sleeve or reach for something without signing."]
        : prompts[cue];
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

function ModelPredictions({ result }: { result?: CandidateInferenceResult | null }) {
  return (
    <section className="panel">
      <h2>
        <Icon name="pulse" />
        {result ? "Last prediction" : "Models in this test"}
      </h2>
      <div className="comparison">
        {installedModels.map((id) => {
          const decision =
            result?.comparisons?.find((row) => row.modelId === id)?.decision ??
            (result?.bundle.id === id ? result.decision : undefined);
          return (
            <div key={id}>
              <span>{modelNames[id]}</span>
              <b>{decision?.kind === "target" ? prompts[decision.label][0] : "—"}</b>
            </div>
          );
        })}
      </div>
      <p className="tip">
        Every model sees the same gesture. Continue with the next prompt even if the prediction was
        wrong or missing.
      </p>
    </section>
  );
}

function TestSession({ onFinish }: { onFinish: (report: AccuracyReport) => void }) {
  const [test] = useState(() => new GuidedTest(installedModels));
  const [plan, setPlan] = useState<Cue[]>([]);
  const [step, setStep] = useState(0);
  const { videoRef, ...demo } = useLiveDemo({ compareInitially: true, timing: test });
  const { camera, snapshot, stop } = demo;
  const running = plan.length > 0;
  const index = Math.floor(step / 2);
  const cue = plan[index];
  const acting = step % 2 === 1;
  const active = camera.status === "active";
  const waiting = camera.status === "requesting";
  const ready = active && !!snapshot?.diagnostics?.processedFrames;
  const result = snapshot?.stableResult;
  const finish = useCallback(() => {
    const report = test.finish();
    stop();
    onFinish(report);
  }, [test, stop, onFinish]);

  useLayoutEffect(() => {
    if (result) test.commit(result);
  }, [test, result]);

  // Open the scoring interval when its instruction reaches the DOM. If the camera stops,
  // discard the interrupted window rather than marking an unseen prompt as a miss.
  useLayoutEffect(() => {
    if (!running) return;
    if (!active || !cue) {
      const id = setTimeout(finish, active ? finishMs : 0);
      return () => clearTimeout(id);
    }
    if (acting) test.open(cue);
    const id = setTimeout(
      () => {
        if (acting) test.close();
        setStep((previous) => previous + 1);
      },
      acting ? actionMs : prepareMs,
    );
    return () => clearTimeout(id);
  }, [test, running, cue, step, acting, active, finish]);

  return (
    <main className="wrap with-models accuracy">
      <div className="heading">
        <div>
          <h1>Accuracy test</h1>
          <p className="intro">50 signs · 10 no-sign checks · About 6 minutes</p>
        </div>
        <span className="mode ready">
          <Icon name="lock" />
          Local only
        </span>
      </div>
      <div className="workspace">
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
                  {!ready
                    ? "Starting"
                    : snapshot?.diagnostics?.detectedHands
                      ? "Hand in view"
                      : "No hand in view"}
                </span>
                <span className="indicator">{running ? "Test in progress" : "Preview"}</span>
              </div>
            )}
            {(active || waiting) && (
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
              No video or landmarks are saved.
            </span>
          </div>
        </section>
        <aside aria-label="Test instructions">
          {running ? (
            <section className="panel">
              <div className="row">
                <h2>Round {Math.min(10, Math.floor(index / 6) + 1)} of 10</h2>
                <span className="phase">
                  {Math.min(50, index - Math.floor(index / 6))} / 50 signs
                </span>
              </div>
              <progress aria-label="Test progress" value={index} max={plan.length} />
              {cue ? <Instructions active={acting} cue={cue} /> : <p role="status">Finishing…</p>}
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
              <button
                className="primary"
                disabled={!ready}
                onClick={() => {
                  test.begin();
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
          <ModelPredictions result={running ? result : null} />
        </aside>
      </div>
    </main>
  );
}

export function Accuracy() {
  const [report, setReport] = useState<AccuracyReport | null>(null);
  return report ? (
    <AccuracySummary report={report} restart={() => setReport(null)} />
  ) : (
    <TestSession onFinish={setReport} />
  );
}
