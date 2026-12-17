import { useEffect, useRef, useState } from "react";

import type { CandidateDecision, ScoredCandidateDecision } from "../inference/candidateDecision";
import type { LiveRecognitionSnapshot } from "../live/liveRecognitionSession";
import { modelNames, type ModelId } from "../modelBundle/comparisonModels";
import { Button, Disclosure, Notice } from "../ui/Controls";
import { Icon } from "./Icons";
import { prompts, type Gesture } from "./prompts";

function percentage(value: number) {
  return value >= 0.9995 ? ">99.9%" : (value * 100).toFixed(1).replace(/\.0$/, "") + "%";
}

export function Prediction({
  decision,
  reason,
  leadingScore,
}: {
  decision?: CandidateDecision;
  reason?: ScoredCandidateDecision["reason"];
  leadingScore?: number;
}) {
  if (decision?.kind === "target" || decision?.kind === "other") {
    const score = decision.confidence * 100;
    return (
      <>
        <strong>{decision.kind === "target" ? prompts[decision.label][0] : "Other motion"}</strong>
        <p>
          Model score <b>{percentage(decision.confidence)}</b>
        </p>
        <meter aria-label="Model score" min={0} max={100} value={score} />
      </>
    );
  }
  if (decision?.kind === "abstain")
    return (
      <>
        <strong>Uncertain</strong>
        <p>
          {reason === "multiple_hands" ? (
            "Keep only one hand in view for the desktop model."
          ) : reason === "too_short" ? (
            "Too few hand frames. Try a slightly longer sign."
          ) : (
            <>
              {leadingScore !== undefined && <>Top score {percentage(leadingScore)}. </>}Return to
              rest and try again.
            </>
          )}
        </p>
      </>
    );
  return (
    <>
      <strong className="empty">No gesture yet</strong>
      <p>Results appear here after a gesture.</p>
    </>
  );
}

function comparisonLabel({
  decision,
  reason,
}: Pick<ScoredCandidateDecision, "decision" | "reason">) {
  if (decision.kind === "target") return prompts[decision.label][0];
  if (decision.kind === "other") return "Other motion";
  if (reason === "multiple_hands") return "Use one hand";
  if (reason === "too_short") return "Too short";
  return "Uncertain";
}

const stages = {
  loading: "Starting",
  ready: "Ready",
  watching: "Watching",
  recording: "Tracking",
  classifying: "Analyzing",
  result: "Result",
  failed: "Unavailable",
};

function LocalSpeech({ result }: { result: LiveRecognitionSnapshot["stableResult"] }) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const lastId = useRef<number | undefined>(undefined);
  const requestId = result?.requestId;
  const label = result?.decision.kind === "target" ? result.decision.label : undefined;

  useEffect(() => {
    if (!voice || !label || requestId === lastId.current) return;
    lastId.current = requestId;
    const speech = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(prompts[label][0]);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    speech.speak(utterance);
    // No speech backlog. Cancel on the next decision, disable, stop or navigation.
    return () => speech.cancel();
  }, [label, requestId, voice]);

  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") return null;
  return (
    <>
      <label className="speech ui-field">
        <input
          type="checkbox"
          checked={!!voice}
          onChange={({ target }) => {
            lastId.current = requestId;
            const local = target.checked
              ? window.speechSynthesis
                  .getVoices()
                  .find((v) => v.localService && /^en(-|$)/i.test(v.lang))
              : undefined;
            setUnavailable(target.checked && !local);
            setVoice(local ?? null);
          }}
        />
        Speak recognized signs on this device
      </label>
      {unavailable && <p role="status">No local English voice is available.</p>}
    </>
  );
}

export function Results({
  snapshot,
  previewOnly,
  comparing = [],
  experimental = false,
}: {
  snapshot: LiveRecognitionSnapshot | null;
  previewOnly: boolean;
  comparing?: readonly ModelId[];
  experimental?: boolean;
}) {
  const [gesture, setGesture] = useState<Gesture>("hello");
  const diagnostics = snapshot?.diagnostics;
  const result = snapshot?.stableResult;
  const models = result?.comparisons?.map(({ modelId }) => modelId) ?? comparing;
  return (
    <aside aria-label="Gesture results">
      <section className="panel">
        <div className="row">
          <h2>
            <Icon name="pulse" />
            Last prediction
          </h2>
          <span className="phase" data-testid="phase">
            {snapshot?.phase === "watching" && diagnostics?.detectorState === "cooldown"
              ? "Resetting"
              : snapshot
                ? stages[snapshot.phase]
                : previewOnly
                  ? "Disabled"
                  : "Idle"}
          </span>
        </div>
        {/* Update the live region once per completed attempt, even for repeated signs.
            Phase labels and frame counters are deliberately outside it. */}
        <Notice className="prediction">
          {snapshot?.phase === "failed" ? (
            <>
              <strong className="empty">Recognition stopped</strong>
              <p>
                {experimental
                  ? "Switch back to the original models or retry setup."
                  : "Retry setup, then start the camera again."}
              </p>
            </>
          ) : snapshot?.phase === "loading" ? (
            <>
              <strong className="empty">Preparing recognition</strong>
              <p>Wait for the tracker before making a sign.</p>
            </>
          ) : previewOnly ? (
            <>
              <strong className="empty">Preview only</strong>
              <p>Recognition needs a verified desktop model and the hand tracker.</p>
            </>
          ) : (
            <Prediction
              key={result?.requestId}
              decision={result?.decision}
              reason={result?.reason}
              leadingScore={result?.rankedScores[0]?.confidence}
            />
          )}
        </Notice>
        {models.length > 0 && (
          <div className="comparison" aria-label="Same gesture comparison" role="group">
            {models.map((modelId, index) => {
              // A single original has no peers. Its decision is the main result.
              const row =
                result?.comparisons?.[index] ??
                (result?.bundle.id === modelId ? result : undefined);
              return (
                <div key={modelId}>
                  <span>
                    {modelNames[modelId].split(" #")[0]}
                    {experimental && index === 0 && <small>Primary</small>}
                  </span>
                  <b>{row ? comparisonLabel(row) : "Waiting"}</b>
                </div>
              );
            })}
            {experimental && (
              <div className="experimental-result" aria-live="polite" aria-atomic="true">
                <span>
                  Dense + Attention v2
                  <small>Experimental</small>
                </span>
                <b key={result?.requestId}>
                  {result?.experimental ? comparisonLabel(result.experimental) : "Waiting"}
                </b>
              </div>
            )}
            <p>
              Scores show how strongly a model favors a gesture. They can be high even for an
              incorrect prediction.
            </p>
          </div>
        )}
        <Disclosure className="tracking-details" label="Tracking details">
          <dl>
            <div>
              <dt>Hands</dt>
              <dd>{diagnostics?.detectedHands ?? 0}</dd>
            </div>
            <div>
              <dt>Processed</dt>
              <dd data-testid="processed-frames">{diagnostics?.processedFrames ?? 0}</dd>
            </div>
            <div>
              <dt>Dropped</dt>
              <dd data-testid="dropped-frames">{diagnostics?.droppedFrames ?? 0}</dd>
            </div>
          </dl>
        </Disclosure>
        {snapshot?.failureCode === "live.recognition.slow" && (
          <p className="warning" role="status">
            Tracking slowed. Pause briefly, then repeat your sign.
          </p>
        )}
        {snapshot && !previewOnly && snapshot.phase !== "failed" && (
          <LocalSpeech result={snapshot.stableResult} />
        )}
      </section>
      <section className="panel">
        <h2>Try a gesture</h2>
        <p className="tip prompt-note">
          Choose a sign for instructions. Your choice doesn’t influence the prediction.
        </p>
        <div className="choices">
          {(Object.keys(prompts) as Gesture[]).map((key) => (
            <Button
              key={key}
              variant="choice"
              aria-pressed={gesture === key}
              onClick={() => setGesture(key)}
            >
              {prompts[key][0]}
            </Button>
          ))}
        </div>
        <p className="tip" aria-live="polite">
          {prompts[gesture][1]}
        </p>
      </section>
    </aside>
  );
}
