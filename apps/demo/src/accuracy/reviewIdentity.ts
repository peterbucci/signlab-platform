import catalog from "../../resources/comparison-models-v1.json";
import { DESKTOP_DECISION_POLICY, DESKTOP_LABELS, exactJson } from "../inference/candidateDecision";
import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import { isDesktopModel, type DesktopBundle, type ModelId } from "../modelBundle/comparisonModels";
import type { ReviewAttempt } from "./attemptReview";
import type { ScoredReview } from "./boundaryReview";

// DiagnosticCapture seals each prompt once. Its number can repeat in a new test,
// so bind the score to the exact window and retained observations in this tab.
// The tokens do not keep either object alive or survive a JSON round trip.
type Source = ReviewAttempt | ReviewAttempt["frames"];
const tokens = new WeakMap<Source, symbol>();

function token(source: Source) {
  let id = tokens.get(source);
  if (!id) {
    id = Symbol();
    tokens.set(source, id);
  }
  return id;
}

export interface ReviewIdentity {
  readonly number: number;
  readonly source: symbol;
  readonly observations: symbol;
  readonly version: DesktopBundle["version"];
  readonly models: readonly { readonly modelId: ModelId; readonly sha256: string }[];
  readonly preprocessing: Readonly<typeof liveDesktopPlan>;
  readonly labels: readonly string[];
  readonly decisionPolicy: string;
}

// The shared worker has already verified these exact catalog digests at startup.
export function reviewIdentity(attempt: ReviewAttempt, models: readonly ModelId[]): ReviewIdentity {
  return {
    number: attempt.number,
    source: token(attempt),
    observations: token(attempt.frames),
    version: "1",
    models: models.map((modelId) => ({ modelId, sha256: catalog[modelId].sha256 })),
    preprocessing: { ...liveDesktopPlan },
    labels: [...DESKTOP_LABELS],
    decisionPolicy: DESKTOP_DECISION_POLICY,
  };
}

export function matchesReview(
  attempt: ReviewAttempt,
  review: ScoredReview,
  models: readonly ModelId[],
): boolean {
  if (!models.length || new Set(models).size !== models.length || !models.every(isDesktopModel))
    return false;
  if (!exactJson(review.identity, reviewIdentity(attempt, models))) return false;
  const { predictions } = review;
  return (
    predictions.length === models.length &&
    models.every((modelId, index) => {
      const prediction = predictions[index];
      return (
        prediction?.modelId === modelId &&
        DESKTOP_LABELS.includes(prediction.label) &&
        Number.isFinite(prediction.score) &&
        prediction.score >= 0 &&
        prediction.score <= 1 &&
        Number.isFinite(prediction.inferenceMs) &&
        prediction.inferenceMs >= 0
      );
    })
  );
}
