import policy from "../../resources/landmark-quality-policy-1.default.json";
import type {
  CandidateFrame,
  CandidateGapEvidence,
  CandidateGapSignal,
  CandidateQualityEvidence,
} from "../inference/candidatePreprocessing";
import { HAND_SLOT_IDS, type BodyAnchor, type HandSlot, type HandSlots } from "./protocol";
import { handTransitionCost } from "./tracking";

const PPM = 1_000_000;

function trustedHand(hand: HandSlot): boolean {
  return (
    hand.present &&
    hand.handedness !== null &&
    hand.handednessConfidence !== null &&
    hand.handednessConfidence * PPM >= policy.handedness_confidence_diagnostic_ppm
  );
}

function trustedAnchor(anchor: BodyAnchor): boolean {
  return [anchor.imagePoint, anchor.worldPoint].every(
    (point) =>
      point !== null &&
      (point.visibility === null ||
        point.visibility * PPM >= policy.pose_visibility_diagnostic_ppm) &&
      (point.presence === null || point.presence * PPM >= policy.pose_presence_diagnostic_ppm),
  );
}

function suspectedSwap(previous: HandSlots, current: HandSlots): boolean {
  if (
    !previous.every(trustedHand) ||
    !current.every(trustedHand) ||
    previous[0].handedness === previous[1].handedness ||
    previous[0].handedness !== current[1].handedness ||
    previous[1].handedness !== current[0].handedness
  )
    return false;
  const cost = (left: HandSlot, right: HandSlot) =>
    handTransitionCost(left.imageLandmarks!, right.imageLandmarks!);
  const stay = cost(previous[0], current[0]) + cost(previous[1], current[1]);
  const cross = cost(previous[0], current[1]) + cost(previous[1], current[0]);
  return cross + policy.suspected_swap_cost_margin_ppm / PPM < stay;
}

/** Derive the interpolation subset of SignLab's quality policy for one rebased event. */
export function candidateQuality(
  frames: readonly CandidateFrame[],
): CandidateQualityEvidence | null {
  const ambiguous = new Set<number>();
  let previousPair = -1;
  for (const [i, frame] of frames.entries()) {
    if (!frame.valid) return null;
    // The live detector cuts events at the absolute bound, before an offline
    // median-cadence check could permit a longer interval. Never bridge a cut.
    if (i > 0) {
      const elapsedUs = frame.relativeTimestampUs - frames[i - 1]!.relativeTimestampUs;
      if (elapsedUs <= 0 || elapsedUs > policy.timestamp_discontinuity_absolute_us) return null;
    }
    if (!frame.hands.every((hand) => hand.present)) continue;
    // Compare successive two-hand frames, even if a single hand stayed visible
    // during the gap. Matching labels on the gap boundaries alone are insufficient.
    if (
      previousPair >= 0 &&
      i > previousPair + 1 &&
      suspectedSwap(frames[previousPair]!.hands, frame.hands)
    ) {
      for (let j = previousPair + 1; j < i; j++) ambiguous.add(j);
    }
    previousPair = i;
  }

  const gaps: CandidateGapEvidence[] = [];
  function collect(
    signal: CandidateGapSignal,
    present: (frame: CandidateFrame) => boolean,
    trusted: (before: CandidateFrame, after: CandidateFrame, firstMissing: number) => boolean,
  ) {
    let left = -1;
    for (const [right, after] of frames.entries()) {
      if (!present(after)) continue;
      const missing = right - left - 1;
      const before = frames[left];
      if (
        before !== undefined &&
        missing > 0 &&
        missing <= policy.max_interpolated_missing_frames &&
        after.relativeTimestampUs - before.relativeTimestampUs <=
          policy.max_interpolation_bridge_us &&
        trusted(before, after, left + 1)
      ) {
        gaps.push({
          signal,
          decision: "interpolate_linear",
          leftObservedFrameIndex: left,
          leftObservedTimestampUs: before.relativeTimestampUs,
          rightObservedFrameIndex: right,
          rightObservedTimestampUs: after.relativeTimestampUs,
        });
      }
      left = right;
    }
  }

  for (const [i, signal] of HAND_SLOT_IDS.entries()) {
    collect(
      signal,
      (frame) => frame.hands[i]!.present,
      (before, after, firstMissing) =>
        !ambiguous.has(firstMissing) &&
        trustedHand(before.hands[i]!) &&
        trustedHand(after.hands[i]!) &&
        before.hands[i]!.handedness === after.hands[i]!.handedness,
    );
  }
  for (const i of [0, 1] as const) {
    collect(
      i === 0 ? "left_shoulder" : "right_shoulder",
      (frame) => frame.bodyAnchors[i].present,
      (before, after) =>
        trustedAnchor(before.bodyAnchors[i]) && trustedAnchor(after.bodyAnchors[i]),
    );
  }
  return { timestampDiscontinuityCount: 0, gaps };
}
