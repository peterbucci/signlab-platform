import {
  BODY_ANCHOR_NAMES,
  HAND_SLOT_IDS,
  type LandmarkFrameMessage,
  type LandmarkPoint,
  type ReportedHandedness,
} from "../landmarks/protocol";
import candidateFeaturePlan from "../../resources/hand-local-64-1.default.json";

const FRAME_COUNT = 64;
const HAND_WIDTH = 63;
const FEATURE_WIDTH = 126;
const TRAJECTORY_WIDTH = 4;
const COMBINED_WIDTH = FEATURE_WIDTH + HAND_SLOT_IDS.length * TRAJECTORY_WIDTH;
const SCALE = 1_000_000;
const SHAPE = [1, FRAME_COUNT, FEATURE_WIDTH] as const;
const GAP_SIGNALS = [...HAND_SLOT_IDS, "left_shoulder", "right_shoulder"] as const;

export type SourceMirrorState = "mirrored" | "not_mirrored";
export type CandidateGapSignal = (typeof GAP_SIGNALS)[number];
export type CandidateFrame = Pick<
  LandmarkFrameMessage,
  "relativeTimestampUs" | "valid" | "hands" | "bodyAnchors"
>;

export interface CandidateGapEvidence {
  readonly signal: CandidateGapSignal;
  readonly decision: "interpolate_linear";
  readonly leftObservedFrameIndex: number;
  readonly leftObservedTimestampUs: number;
  readonly rightObservedFrameIndex: number;
  readonly rightObservedTimestampUs: number;
}

export interface CandidateQualityEvidence {
  readonly timestampDiscontinuityCount: number;
  readonly gaps: readonly CandidateGapEvidence[];
}

type Point = readonly [number, number, number];
type HandValue = {
  readonly world: readonly Point[];
  readonly handedness: ReportedHandedness;
  readonly palm: readonly Point[] | null;
};
type Sample<T> = { readonly value: T; readonly evidence: "observed" | "interpolated" };

function deepEqual(value: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(value) &&
      value.length === expected.length &&
      expected.every((item, index) => deepEqual(value[index], item))
    );
  }
  if (typeof expected === "object" && expected !== null) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const actual = value as Record<string, unknown>;
    const entries = Object.entries(expected);
    return (
      Object.keys(actual).length === entries.length &&
      entries.every(([key, item]) => deepEqual(actual[key], item))
    );
  }
  return value === expected;
}

function requireCandidatePlan(plan: unknown): void {
  if (!deepEqual(plan, candidateFeaturePlan)) {
    throw new Error("candidate.preprocessing.unsupported_feature_plan");
  }
}

const safeTimestamp = (value: number) => Number.isSafeInteger(value) && value >= 0;

function xyz(point: LandmarkPoint | null): Point {
  if (point === null || ![point.x, point.y, point.z].every(Number.isFinite)) {
    throw new Error("candidate.preprocessing.invalid_landmarks");
  }
  return [point.x, point.y, point.z];
}

function handAt(frame: CandidateFrame, slotIndex: number, includeBody = false): HandValue | null {
  const slot = HAND_SLOT_IDS[slotIndex];
  const hand = frame.hands[slotIndex];
  if (slot === undefined || hand?.slotId !== slot) {
    throw new Error("candidate.preprocessing.invalid_hand_slots");
  }
  if (!frame.valid || !hand.present) return null;
  if (
    (hand.handedness !== "left" && hand.handedness !== "right") ||
    hand.handednessConfidence === null ||
    !Number.isFinite(hand.handednessConfidence) ||
    hand.handednessConfidence < 0 ||
    hand.handednessConfidence > 1 ||
    hand.worldLandmarks?.length !== 21
  ) {
    throw new Error("candidate.preprocessing.invalid_hand");
  }
  const image = hand.imageLandmarks;
  if (includeBody && image?.length !== 21) {
    throw new Error("candidate.preprocessing.invalid_hand");
  }
  // The combined plan uses just these four image points. Keep image geometry
  // out of the hand-local model's hot path.
  const palm = includeBody
    ? candidateFeaturePlan.body_relative.palm_landmarks.map((index) => xyz(image?.[index] ?? null))
    : null;
  return { world: hand.worldLandmarks.map(xyz), handedness: hand.handedness, palm };
}

function anchorAt(frame: CandidateFrame, name: "left_shoulder" | "right_shoulder"): Point | null {
  const index = BODY_ANCHOR_NAMES.indexOf(name);
  const anchor = frame.bodyAnchors[index];
  if (anchor?.name !== name) throw new Error("candidate.preprocessing.invalid_body_anchors");
  return !frame.valid || !anchor.present ? null : xyz(anchor.imagePoint);
}

function signalAt(frame: CandidateFrame, signal: CandidateGapSignal): HandValue | Point | null {
  if (signal === "hand_0") return handAt(frame, 0);
  if (signal === "hand_1") return handAt(frame, 1);
  return anchorAt(frame, signal);
}

function validateInputs(
  frames: readonly CandidateFrame[],
  quality: CandidateQualityEvidence,
  includeBody: boolean,
): void {
  if (
    frames.length === 0 ||
    frames[0]?.relativeTimestampUs !== 0 ||
    quality.timestampDiscontinuityCount !== 0
  ) {
    throw new Error("candidate.preprocessing.invalid_timeline");
  }
  frames.forEach((frame, index) => {
    if (
      !safeTimestamp(frame.relativeTimestampUs) ||
      (index > 0 &&
        (frames[index - 1]?.relativeTimestampUs ?? Infinity) >= frame.relativeTimestampUs) ||
      !HAND_SLOT_IDS.every((slot, slotIndex) => frame.hands[slotIndex]?.slotId === slot) ||
      !BODY_ANCHOR_NAMES.every((name, anchorIndex) => frame.bodyAnchors[anchorIndex]?.name === name)
    ) {
      throw new Error("candidate.preprocessing.invalid_timeline");
    }
    HAND_SLOT_IDS.forEach((_, slotIndex) => void handAt(frame, slotIndex, includeBody));
  });
  quality.gaps.forEach((gap) => {
    const interior = frames.slice(gap.leftObservedFrameIndex + 1, gap.rightObservedFrameIndex);
    if (
      !GAP_SIGNALS.includes(gap.signal) ||
      gap.decision !== "interpolate_linear" ||
      ![
        gap.leftObservedFrameIndex,
        gap.rightObservedFrameIndex,
        gap.leftObservedTimestampUs,
        gap.rightObservedTimestampUs,
      ].every(safeTimestamp) ||
      gap.rightObservedFrameIndex <= gap.leftObservedFrameIndex + 1 ||
      frames[gap.leftObservedFrameIndex]?.relativeTimestampUs !== gap.leftObservedTimestampUs ||
      frames[gap.rightObservedFrameIndex]?.relativeTimestampUs !== gap.rightObservedTimestampUs ||
      signalAt(frames[gap.leftObservedFrameIndex]!, gap.signal) === null ||
      signalAt(frames[gap.rightObservedFrameIndex]!, gap.signal) === null ||
      interior.some((frame) => signalAt(frame, gap.signal) !== null)
    ) {
      throw new Error("candidate.preprocessing.invalid_gap_evidence");
    }
  });
}

function roundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function elapsedGrid(finalUs: number): number[] {
  const maximumSpan = roundHalfUp((1_000_000 - 1) * SCALE, 30);
  if (finalUs > maximumSpan) throw new Error("candidate.preprocessing.timeline_too_long");
  const output: number[] = [];
  for (let index = 0; ; index += 1) {
    const timestamp = roundHalfUp(index * SCALE, 30);
    if (timestamp > finalUs) break;
    output.push(timestamp);
  }
  if (output.at(-1) !== finalUs) output.push(finalUs);
  return output;
}

function lowerBound(frames: readonly CandidateFrame[], targetUs: number): number {
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((frames[middle]?.relativeTimestampUs ?? Infinity) < targetUs) low = middle + 1;
    else high = middle;
  }
  return low;
}

function sample<T>(
  frames: readonly CandidateFrame[],
  quality: CandidateQualityEvidence,
  signal: CandidateGapSignal,
  targetUs: number,
  read: (frame: CandidateFrame) => T | null,
  blend: (left: T, right: T, ratio: number) => T | null,
): Sample<T> | null {
  const position = lowerBound(frames, targetUs);
  const exact = frames[position];
  if (exact?.relativeTimestampUs === targetUs) {
    const value = read(exact);
    if (value !== null) return { value, evidence: "observed" };
  }
  const gap = quality.gaps.find((item) => {
    return (
      item.signal === signal &&
      item.leftObservedTimestampUs <= targetUs &&
      targetUs <= item.rightObservedTimestampUs
    );
  });
  const leftIndex = gap?.leftObservedFrameIndex ?? position - 1;
  const rightIndex = gap?.rightObservedFrameIndex ?? position;
  const leftFrame = frames[leftIndex];
  const rightFrame = frames[rightIndex];
  if (leftFrame === undefined || rightFrame === undefined) return null;
  const left = read(leftFrame);
  const right = read(rightFrame);
  const elapsed = rightFrame.relativeTimestampUs - leftFrame.relativeTimestampUs;
  if (
    left === null ||
    right === null ||
    elapsed <= 0 ||
    targetUs < leftFrame.relativeTimestampUs ||
    targetUs > rightFrame.relativeTimestampUs
  )
    return null;
  const value = blend(left, right, (targetUs - leftFrame.relativeTimestampUs) / elapsed);
  return value === null ? null : { value, evidence: "interpolated" };
}

function interpolatePoint(left: Point, right: Point, ratio: number): Point {
  return [0, 1, 2].map(
    (axis) => left[axis]! + (right[axis]! - left[axis]!) * ratio,
  ) as unknown as Point;
}

function sampleHand(
  frames: readonly CandidateFrame[],
  quality: CandidateQualityEvidence,
  slotIndex: number,
  targetUs: number,
  includeBody: boolean,
): Sample<HandValue> | null {
  return sample(
    frames,
    quality,
    HAND_SLOT_IDS[slotIndex] ?? "hand_0",
    targetUs,
    (frame) => handAt(frame, slotIndex, includeBody),
    (left, right, ratio) =>
      left.handedness !== right.handedness
        ? null
        : {
            handedness: left.handedness,
            world: left.world.map((point, index) =>
              interpolatePoint(point, right.world[index]!, ratio),
            ),
            palm:
              left.palm?.map((point, index) =>
                interpolatePoint(point, right.palm![index]!, ratio),
              ) ?? null,
          },
  );
}

function localPoints(hand: HandValue, mirrored: boolean): readonly Point[] | null {
  const points = hand.world.map(([x, y, z]) => [mirrored ? -x : x, y, z] as const);
  const wrist = points[0];
  const middleMcp = points[9];
  if (wrist === undefined || middleMcp === undefined) return null;
  const scale = Math.hypot(
    middleMcp[0] - wrist[0],
    middleMcp[1] - wrist[1],
    middleMcp[2] - wrist[2],
  );
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const corrected = mirrored ? hand.handedness : hand.handedness === "left" ? "right" : "left";
  const sign = corrected === "left" ? -1 : 1;
  return points.map(([x, y, z]) => [
    (sign * (x - wrist[0])) / scale,
    (y - wrist[1]) / scale,
    (z - wrist[2]) / scale,
  ]);
}

function modelValue(value: number, combined: boolean): number {
  const scaled = Math.abs(value) * SCALE;
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) {
    throw new Error("candidate.preprocessing.invalid_feature_value");
  }
  const integer = Math.floor(scaled + 0.5) * (value < 0 ? -1 : 1);
  // The GRU loader casts values_q to float32 *before* division. This matters
  // above 2^24, possible when the two tracked shoulders nearly coincide.
  if (integer === 0) return 0;
  return Math.fround((combined ? Math.fround(integer) : integer) / SCALE);
}

function selectionIndices(count: number): number[] {
  if (count <= FRAME_COUNT) return Array.from({ length: count }, (_, index) => index);
  return Array.from({ length: FRAME_COUNT }, (_, index) =>
    Math.floor((2 * index * (count - 1) + FRAME_COUNT - 1) / (2 * (FRAME_COUNT - 1))),
  );
}

const imageX = (point: Point, mirrored: boolean) => (mirrored ? 1 - point[0] : point[0]);

function sampleBody(
  frames: readonly CandidateFrame[],
  quality: CandidateQualityEvidence,
  targetUs: number,
  mirrored: boolean,
) {
  const shoulder = (name: "left_shoulder" | "right_shoulder") =>
    sample(frames, quality, name, targetUs, (frame) => anchorAt(frame, name), interpolatePoint);
  const left = shoulder("left_shoulder");
  const right = shoulder("right_shoulder");
  if (left === null || right === null) return null;
  const leftX = imageX(left.value, mirrored);
  const rightX = imageX(right.value, mirrored);
  const scale = Math.hypot(rightX - leftX, right.value[1] - left.value[1]);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return {
    centerX: (leftX + rightX) / 2,
    centerY: (left.value[1] + right.value[1]) / 2,
    scale,
    observed: left.evidence === "observed" && right.evidence === "observed",
  };
}

export function preprocessCandidate(
  frames: readonly CandidateFrame[],
  sourceMirrorState: SourceMirrorState,
  quality: CandidateQualityEvidence,
  featurePlan: unknown,
) {
  requireCandidatePlan(featurePlan);
  return { ...preprocess(frames, sourceMirrorState, quality, false), shape: SHAPE };
}

// PopSign GRU combined_64_frames v1 shares all local, timeline and quantization
// rules with hand_local_64_frames. Only the eight trailing values differ.
export function preprocessCombined(
  frames: readonly CandidateFrame[],
  sourceMirrorState: SourceMirrorState,
  quality: CandidateQualityEvidence,
): Float32Array {
  return preprocess(frames, sourceMirrorState, quality, true).values;
}

function preprocess(
  frames: readonly CandidateFrame[],
  sourceMirrorState: SourceMirrorState,
  quality: CandidateQualityEvidence,
  includeBody: boolean,
) {
  if (sourceMirrorState !== "mirrored" && sourceMirrorState !== "not_mirrored") {
    throw new Error("candidate.preprocessing.invalid_mirror_state");
  }
  validateInputs(frames, quality, includeBody);
  const sourceGrid = elapsedGrid(frames.at(-1)!.relativeTimestampUs);
  const selected = selectionIndices(sourceGrid.length);
  const width = includeBody ? COMBINED_WIDTH : FEATURE_WIDTH;
  const values = new Float32Array(FRAME_COUNT * width);
  const validMask = new Uint8Array(values.length);
  const observedMask = new Uint8Array(values.length);
  const interpolatedMask = new Uint8Array(values.length);
  const handPresentMask = new Uint8Array(FRAME_COUNT * 2);
  const bodyAvailableMask = new Uint8Array(FRAME_COUNT);
  const paddingMask = new Uint8Array(FRAME_COUNT);
  const timestampsUs = selected.map((index) => sourceGrid[index]!);
  const mirrored = sourceMirrorState === "mirrored";

  const write = (index: number, value: number, observed: boolean) => {
    values[index] = modelValue(value, includeBody);
    validMask[index] = 1;
    if (observed) observedMask[index] = 1;
    else interpolatedMask[index] = 1;
  };

  selected.forEach((sourceIndex, outputIndex) => {
    const targetUs = sourceGrid[sourceIndex]!;
    const offset = outputIndex * width;
    const body = sampleBody(frames, quality, targetUs, mirrored);
    if (body !== null) bodyAvailableMask[outputIndex] = 1;
    HAND_SLOT_IDS.forEach((_, slotIndex) => {
      const sampled = sampleHand(frames, quality, slotIndex, targetUs, includeBody);
      if (sampled === null) return;
      handPresentMask[outputIndex * 2 + slotIndex] = 1;
      const observed = sampled.evidence === "observed";
      localPoints(sampled.value, mirrored)?.forEach((coordinates, landmarkIndex) =>
        coordinates.forEach((value, axisIndex) => {
          write(offset + slotIndex * HAND_WIDTH + landmarkIndex * 3 + axisIndex, value, observed);
        }),
      );
      const { palm } = sampled.value;
      if (body === null || palm === null) return;
      // Undo source mirroring before computing the centroid. Do not apply
      // anatomical handedness correction to the image-space trajectory.
      const wrist = palm[0]!;
      const palmX = palm.reduce((sum, point) => sum + imageX(point, mirrored), 0) / palm.length;
      const palmY = palm.reduce((sum, point) => sum + point[1], 0) / palm.length;
      const start = offset + FEATURE_WIDTH + slotIndex * TRAJECTORY_WIDTH;
      const observedTrajectory = observed && body.observed;
      write(start, (imageX(wrist, mirrored) - body.centerX) / body.scale, observedTrajectory);
      write(start + 1, (wrist[1] - body.centerY) / body.scale, observedTrajectory);
      write(start + 2, (palmX - body.centerX) / body.scale, observedTrajectory);
      write(start + 3, (palmY - body.centerY) / body.scale, observedTrajectory);
    });
  });

  const lastSelectedTimestamp = timestampsUs.at(-1)!;
  for (let index = selected.length; index < FRAME_COUNT; index += 1) {
    paddingMask[index] = 1;
    const offset = index - selected.length + 1;
    timestampsUs.push(lastSelectedTimestamp + roundHalfUp(offset * SCALE, 30));
  }
  if (!values.every(Number.isFinite)) throw new Error("candidate.preprocessing.invalid_tensor");
  return {
    values,
    validMask,
    observedMask,
    interpolatedMask,
    handPresentMask,
    bodyAvailableMask,
    paddingMask,
    timestampsUs,
  };
}
