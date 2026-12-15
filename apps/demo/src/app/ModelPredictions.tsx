import { useId, useState, type KeyboardEvent } from "react";

import type { Cue, Gesture } from "../accuracy/guidedTest";
import type { CandidateInferenceResult } from "../inference/candidateInferenceProtocol";
import { installedModels, modelNames, type ModelId } from "../modelBundle/comparisonModels";
import { Icon } from "./Icons";
import "./ModelPredictions.css";
import { prompts } from "./prompts";

const tabs = ["Last prediction", "Current sign"] as const;
type Phase = "setup" | "preparing" | "active" | "settling" | "paused";

interface Props {
  result: CandidateInferenceResult | null | undefined;
  cue: Cue | undefined;
  phase: Phase;
  first: Partial<Record<ModelId, Gesture>>;
}

function lastPrediction(result: Props["result"], id: ModelId) {
  const decision =
    result?.comparisons?.find((row) => row.modelId === id)?.decision ??
    (result?.bundle.id === id ? result.decision : undefined);
  return <b>{decision?.kind === "target" ? prompts[decision.label][0] : "\u2014"}</b>;
}

function currentPrediction(cue: Props["cue"], phase: Phase, label?: Gesture) {
  if (!cue || phase === "setup") return <b>{"\u2014"}</b>;
  const control = cue === "idle" || cue === "movement";
  if (phase === "preparing" || !label) {
    if (phase !== "paused") return <span className="prediction-wait">Waiting</span>;
    return control ? (
      <b className="prediction-match">Quiet</b>
    ) : (
      <b className="prediction-error">Missed</b>
    );
  }
  return (
    <span className="prediction-score">
      <b>{prompts[label][0]}</b>
      <span className={label === cue ? "prediction-match" : "prediction-error"}>
        {label === cue ? "Match" : control ? "False activation" : "Wrong"}
      </span>
    </span>
  );
}

function scoringTip(cue: Props["cue"]) {
  if (cue === "idle" || cue === "movement") {
    return "No sign expected. Every sign detected during this check counts as a false activation.";
  }
  return (
    <>
      {cue && (
        <>
          Expected <strong>{prompts[cue][0]}</strong>.{" "}
        </>
      )}
      Only the first sign each model recognizes counts toward accuracy.
    </>
  );
}

export function ModelPredictions({ result, cue, phase, first }: Props) {
  const id = useId();
  const [selected, setSelected] = useState(0);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        next = 1 - selected;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setSelected(next);
    event.currentTarget.querySelectorAll("button")[next]?.focus();
  }

  return (
    <section className="panel model-predictions">
      <h2 id={id}>
        <Icon name="pulse" />
        Models in this test
      </h2>
      <div className="prediction-tabs" role="tablist" aria-labelledby={id} onKeyDown={navigate}>
        {tabs.map((name, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={id + "-tab-" + index}
            aria-controls={id + "-panel-" + index}
            aria-selected={selected === index}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)}
          >
            {name}
          </button>
        ))}
      </div>
      {tabs.map((name, index) => (
        <div
          key={name}
          role="tabpanel"
          id={id + "-panel-" + index}
          aria-labelledby={id + "-tab-" + index}
          tabIndex={0}
          hidden={selected !== index}
        >
          {selected === index && (
            <>
              <div className="comparison" aria-live="polite" aria-atomic="true">
                {installedModels.map((model) => (
                  <div key={model}>
                    <span>{modelNames[model]}</span>
                    {selected === 0
                      ? lastPrediction(result, model)
                      : currentPrediction(cue, phase, first[model])}
                  </div>
                ))}
              </div>
              <p className="tip">
                {selected === 0
                  ? "All models see the same gesture. This view updates with each new prediction."
                  : scoringTip(cue)}
              </p>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
