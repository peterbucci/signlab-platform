import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import type { ReviewAttempt, ReviewClip, ReviewFrame } from "./attemptReview";
import {
  clipBounds,
  frameProblem,
  type IntervalProblem,
  selectInterval,
  trackingGap,
} from "./boundarySelection";

export type InvalidReason =
  | IntervalProblem
  | "notSubmitted"
  | "notShown"
  | "invalid"
  | "multiple_hands"
  | "overflow"
  | "unfinished";

export function discardedSegments(attempt: ReviewAttempt): InvalidReason[] {
  const reasons: InvalidReason[] = [];
  for (const { seq, discardReason } of attempt.frames) {
    if (seq < attempt.first || seq > attempt.last || !discardReason) continue;
    reasons.push(discardReason === "too_short" ? "short" : discardReason);
  }
  return reasons;
}

export function invalidClipReason(
  attempt: ReviewAttempt,
  clip: ReviewClip,
): InvalidReason | undefined {
  if (clip.status === "not submitted") return "notSubmitted";
  if (clip.status === "unpresented") return "notShown";
  const bounds = clipBounds(attempt.frames, clip);
  if (!bounds) return "incomplete";
  const selection = selectInterval(attempt, bounds);
  return selection.ok ? undefined : selection.code;
}

// Rest before and after movement is expected. Only call a missing hand a loss
// when tracked samples on both sides fall within the same prompt.
export function observationQuality({ frames, first, last }: ReviewAttempt) {
  let previous: ReviewFrame | undefined;
  let tracked: ReviewFrame | undefined;
  let handLoss = false;
  let gap = false;
  let reset = false;
  for (const frame of frames) {
    if (frame.seq < first || frame.seq > last) continue;
    gap ||= trackingGap(frame, previous, tracked);
    reset ||= !!frame.reset;
    if (frame.xyz) {
      if (tracked && !previous?.xyz) handLoss = true;
      tracked = frame;
    }
    previous = frame;
  }
  return { noFrames: !previous, noHand: !!previous && !tracked, handLoss, gap, reset };
}

// The default markers can cross a gap even when another range is valid.
// Scan contiguous runs once, including the available preparation and settling
// frames. As in selectInterval, each run needs a tracked sample in the prompt.
export function unscorableReason({
  frames,
  first,
  last,
}: ReviewAttempt): IntervalProblem | undefined {
  let previous: ReviewFrame | undefined;
  let tracked: ReviewFrame | undefined;
  let count = 0;
  let overlaps = false;
  let reason: IntervalProblem | undefined;
  for (const frame of frames) {
    const active = first <= frame.seq && frame.seq <= last;
    const problem = frameProblem(frame, previous, tracked);
    if (problem) {
      if (active || overlaps) reason ??= problem.code;
      count = 0;
      overlaps = false;
      previous = undefined;
      tracked = undefined;
      // A gap before a good sample allows a fresh start at that sample.
      // A reset or malformed sample must be excluded altogether.
      if (frameProblem(frame)) continue;
    }
    previous = frame;
    if (!frame.xyz) continue;
    tracked = frame;
    count++;
    overlaps ||= active;
    if (overlaps && count >= liveDesktopPlan.minimum_observed_frames) return;
  }
  return reason ?? (overlaps ? "short" : "incomplete");
}
