import { exactJson } from "../inference/candidateDecision";
import type { ModelId } from "../modelBundle/comparisonModels";
import type { ReviewAttempt } from "./attemptReview";
import type { ReviewEntry, ScoredReview } from "./boundaryReview";
import { clipBounds, selectInterval, type IntervalProblem } from "./boundarySelection";
import { scoreTolerance } from "./diagnosticReplay";
import { gestures, type CompletedPrompt, type Gesture } from "./guidedTest";
import {
  discardedSegments,
  invalidClipReason,
  observationQuality,
  unscorableReason,
  type InvalidReason,
} from "./observationQuality";
import { matchesReview } from "./reviewIdentity";

export type Exclusion =
  | IntervalProblem
  | "notRecorded"
  | "unreviewed"
  | "duplicate"
  | "truncated"
  | "mismatch"
  | "changedResult"
  | "invalidAutomatic";

export interface Evidence {
  gesture: Gesture;
  labels: CompletedPrompt["labels"];
  tracking?: ReturnType<typeof observationQuality>;
  invalid: InvalidReason[];
  exploratory: boolean;
  exclusion?: Exclusion;
  review?: ScoredReview;
  sameInterval: Set<ModelId>;
}

// Require the actual visible results used by GuidedTest, including extras.
// A submitted prediction that never reached the screen is still a live miss.
function matchesLive(prompt: CompletedPrompt, attempt: ReviewAttempt, models: readonly ModelId[]) {
  const shown = attempt.clips.filter((c) => c.inPrompt && c.status === "presented");
  return models.every((id, index) => {
    const labels: Gesture[] = [];
    for (const clip of shown) {
      const p = clip.predictions[index];
      if (clip.predictions.length !== models.length || p?.modelId !== id) return false;
      if (p.label !== null) {
        if (
          !gestures.includes(p.label) ||
          p.score === null ||
          !Number.isFinite(p.score) ||
          p.score < 0 ||
          p.score > 1
        )
          return false;
        labels.push(p.label);
      }
    }
    return exactJson(labels, prompt.labels.get(id) ?? []);
  });
}

function checkPair(
  row: Evidence,
  attempt: ReviewAttempt,
  entry: ReviewEntry | undefined,
  models: readonly ModelId[],
): Exclusion | undefined {
  if (attempt.truncated) return "truncated";
  const review = entry?.first;
  if (!review) return unscorableReason(attempt) ?? "unreviewed";
  if (!review.blinded || !matchesReview(attempt, review, models)) return "mismatch";
  const selected = selectInterval(attempt, review.bounds);
  if (!selected.ok) return selected.code;
  if (selected.count !== review.count) return "mismatch";
  // A model can abstain before its first visible target. Match the first
  // actual guess for that model, never substitute a more favorable extra.
  for (const [i, id] of models.entries()) {
    if (!row.labels.get(id)?.length) continue;
    const clip = attempt.clips.find(
      (c) => c.inPrompt && c.status === "presented" && c.predictions[i]?.label,
    );
    if (!clip || invalidClipReason(attempt, clip)) return "invalidAutomatic";
    const original = clipBounds(attempt.frames, clip)!;
    if (original.start !== review.bounds.start || original.end !== review.bounds.end) continue;
    row.sameInterval.add(id);
    const before = clip.predictions[i]!;
    const after = review.predictions[i]!;
    if (before.label !== after.label || Math.abs(before.score! - after.score) > scoreTolerance)
      return "changedResult";
  }
  row.review = review;
}

export function pairedEvidence(
  prompts: readonly CompletedPrompt[],
  attempts: readonly ReviewAttempt[],
  entries: ReadonlyMap<number, ReviewEntry>,
  models: readonly ModelId[],
) {
  const windows = new Map<number, ReviewAttempt | null>();
  for (const attempt of attempts)
    windows.set(attempt.number, windows.has(attempt.number) ? null : attempt);

  const rows: Evidence[] = [];
  for (const prompt of prompts) {
    if (prompt.cue === "idle" || prompt.cue === "movement") continue;
    const row: Evidence = {
      gesture: prompt.cue,
      labels: prompt.labels,
      invalid: [],
      exploratory: false,
      sameInterval: new Set(),
    };
    rows.push(row);
    const attempt = windows.get(prompt.number);
    if (!attempt) {
      row.exclusion = attempt === null ? "duplicate" : "notRecorded";
      continue;
    }
    if (
      attempt.cue !== prompt.cue ||
      attempt.first !== prompt.first ||
      attempt.last !== prompt.last ||
      !matchesLive(prompt, attempt, models)
    ) {
      row.exclusion = "mismatch";
      continue;
    }
    row.tracking = observationQuality(attempt);
    row.invalid = discardedSegments(attempt);
    for (const clip of attempt.clips) {
      if (!clip.inPrompt) continue;
      const reason = invalidClipReason(attempt, clip);
      if (reason) row.invalid.push(reason);
    }
    const entry = entries.get(prompt.number);
    row.exploratory = entry?.latest?.blinded === false;
    row.exclusion = checkPair(row, attempt, entry, models);
  }
  return rows;
}
