import { useEffect, useRef, useState } from "react";

import type { CandidateDecision, CandidateLabel } from "../inference/candidateDecision";
import type { LiveRecognitionSnapshot } from "../live/liveRecognitionSession";
import { Icon } from "./Icons";

type Gesture = Exclude<CandidateLabel, "other">;
const prompts = {
  hello: ["Hello", "Bring your open hand to your forehead, then move it outward."],
  no: ["No", "Bring your index and middle fingers down to meet your thumb."],
  please: ["Please", "Move a flat hand in a small circle over your chest."],
  thank_you: ["Thank you", "Start with fingertips at your chin and move your hand forward."],
  yes: ["Yes", "Make a loose fist and nod it up and down at the wrist."],
} as const satisfies Record<Gesture, readonly [string, string]>;

export function Prediction({ decision }: { decision?: CandidateDecision }) {
  if (decision?.kind === "target" || decision?.kind === "other") {
    const score = Math.round(decision.confidence * 100);
    return (
      <>
        <strong>{decision.kind === "target" ? prompts[decision.label][0] : "Other motion"}</strong>
        <p>
          Model score <b>{score}%</b>
        </p>
        <meter aria-label="Model score" min={0} max={100} value={score} />
      </>
    );
  }
  if (decision?.kind === "abstain")
    return (
      <>
        <strong>Uncertain</strong>
        <p>Return to rest and try again.</p>
      </>
    );
  return (
    <>
      <strong className="empty">No gesture yet</strong>
      <p>Results appear here after a gesture.</p>
    </>
  );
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
      <label className="speech">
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
}: {
  snapshot: LiveRecognitionSnapshot | null;
  previewOnly: boolean;
}) {
  const [gesture, setGesture] = useState<Gesture>("hello");
  const diagnostics = snapshot?.diagnostics;
  return (
    <aside aria-label="Gesture results">
      <section className="panel">
        <div className="row">
          <h2>
            <Icon name="pulse" />
            Last prediction
          </h2>
          <span className="phase" data-testid="phase">
            {snapshot ? stages[snapshot.phase] : previewOnly ? "Disabled" : "Idle"}
          </span>
        </div>
        <div className="prediction" role="status">
          {previewOnly ? (
            <>
              <strong className="empty">Preview only</strong>
              <p>Recognition needs a verified local model and both tracking files.</p>
            </>
          ) : (
            <Prediction decision={snapshot?.stableResult?.decision} />
          )}
        </div>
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
        <div className="choices">
          {(Object.keys(prompts) as Gesture[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={gesture === key}
              onClick={() => setGesture(key)}
            >
              {prompts[key][0]}
            </button>
          ))}
        </div>
        <p className="tip" aria-live="polite">
          {prompts[gesture][1]}
        </p>
      </section>
    </aside>
  );
}
