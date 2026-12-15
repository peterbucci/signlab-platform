import type { ReplayPrediction } from "../inference/replayInference";
import type { Bounds } from "./boundarySelection";
import type { ReviewIdentity } from "./reviewIdentity";

export interface ScoredReview {
  readonly identity: ReviewIdentity;
  readonly bounds: Bounds;
  readonly predictions: readonly ReplayPrediction[];
  readonly count: number;
  readonly blinded: boolean;
}

// An entry also records that the reviewer has seen the original result. Discarding
// a score must never make a subsequent selection eligible for blinded analysis.
export interface ReviewEntry {
  readonly first?: ScoredReview;
  readonly latest?: ScoredReview;
}

export function saveReview(entry: ReviewEntry | undefined, review: ScoredReview): ReviewEntry {
  return {
    first: entry?.first ?? (review.blinded && !entry ? review : undefined),
    latest: review,
  };
}
