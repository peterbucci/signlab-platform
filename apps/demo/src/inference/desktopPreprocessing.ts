import v1 from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v1.json";
import v2 from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v2.json";
import { exactJson } from "./candidateDecision";
import type { CandidateFrame } from "./candidatePreprocessing";

const plans = { v1, v2 };
type DesktopVersion = keyof typeof plans;
type DesktopPlan = (typeof plans)[DesktopVersion];
export const LIVE_DESKTOP_VERSION = "v1";
export const liveDesktopPlan = plans[LIVE_DESKTOP_VERSION];

const LANDMARK_COUNT = 21;
const POSITION_WIDTH = LANDMARK_COUNT * 3;
const FEATURE_WIDTH = POSITION_WIDTH * 2;
const f32 = Math.fround;

/** The desktop model saw one hand. A two-hand detector can start on the
 * other hand or change detection order within a gesture. Never splice them. */
export function desktopRejection(
  frames: readonly CandidateFrame[],
): "multiple_hands" | "too_short" | null {
  let count = 0;
  let slot: number | undefined;
  for (const frame of frames) {
    if (!frame.valid) continue;
    for (const [index, hand] of frame.hands.entries()) {
      if (!hand.present) continue;
      if (slot !== undefined && index !== slot) return "multiple_hands";
      slot = index;
      count++;
    }
  }
  return count >= liveDesktopPlan.minimum_observed_frames ? null : "too_short";
}

function observedPositions(frames: readonly CandidateFrame[]): Float32Array[] {
  const positions: Float32Array[] = [];
  let previousUs = -1;
  for (const frame of frames) {
    const timeUs = frame.relativeTimestampUs;
    if (!frame.valid || !Number.isSafeInteger(timeUs) || timeUs <= previousUs) {
      throw new Error("desktop.preprocessing.invalid_timeline");
    }
    previousUs = timeUs;
    // The original single-hand camera used the first unmirrored image detection.
    // Tracking can put that detection in either slot in the two-hand browser worker.
    const hand = frame.hands.find((slot) => slot.present && slot.detectorIndex === 0);
    if (!hand && !frame.hands.some((slot) => slot.present)) continue;
    const points = hand?.imageLandmarks;
    if (points?.length !== LANDMARK_COUNT) throw new Error("desktop.preprocessing.invalid_hand");
    const row = new Float32Array(POSITION_WIDTH);
    for (const [index, { x, y, z }] of points.entries()) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new Error("desktop.preprocessing.invalid_landmarks");
      }
      row[index * 3] = x;
      row[index * 3 + 1] = y;
      row[index * 3 + 2] = z;
    }
    if (!row.every(Number.isFinite)) throw new Error("desktop.preprocessing.invalid_landmarks");
    positions.push(row);
  }
  if (!positions.length) throw new Error("desktop.preprocessing.empty_segment");
  return positions;
}

function subtractLegacyWrist(row: Float32Array): void {
  // Match np.repeat(wrist, 21, axis=1) in BOTH original transforms. This gives
  // blocks of 21 x, 21 y and 21 z values, even though the input interleaves XYZ.
  const wrist = row.slice(0, 3);
  for (let column = 0; column < POSITION_WIDTH; column++) {
    row[column] = row[column]! - wrist[Math.floor(column / LANDMARK_COUNT)]!;
  }
}

function centerOnWrist(row: Float32Array): void {
  // Work backwards so the original XYZ wrist remains available through joint 1.
  for (let column = POSITION_WIDTH - 1; column >= 0; column--) {
    row[column] = row[column]! - row[column % 3]!;
  }
}

function normalizedPositions(
  observations: readonly Float32Array[],
  version: DesktopVersion,
): Float32Array[] {
  const plan = plans[version];
  const last = observations.length - 1;
  return Array.from({ length: plan.sequence_length }, (_, index) => {
    // Live resample_sequence uses float32 linspace indices and np.interp before
    // the plan runs. Its second resampling step is an identity at 30 frames.
    const time = f32(index * (last / (plan.sequence_length - 1)));
    const lower = Math.floor(time);
    const left = observations[lower]!;
    const right = observations[Math.ceil(time)]!;
    const row = left.map((value, column) => value + (right[column]! - value) * (time - lower));
    if (version === "v1") subtractLegacyWrist(row);
    else centerOnWrist(row);
    let distanceSquared = 0;
    for (let axis = 0; axis < 3; axis++) {
      const delta = f32(row[plan.reference_landmark * 3 + axis]! - row[axis]!);
      distanceSquared = f32(distanceSquared + f32(delta * delta));
    }
    const scale = Math.max(f32(Math.sqrt(distanceSquared)), f32(plan.minimum_hand_scale));
    if (!Number.isFinite(scale)) throw new Error("desktop.preprocessing.invalid_features");
    if (version === "v1") subtractLegacyWrist(row);
    for (let column = 0; column < POSITION_WIDTH; column++) row[column] = row[column]! / scale;
    return row;
  });
}

function positionsAndVelocity(positions: readonly Float32Array[]): Float32Array {
  const smoothed = positions.map((row, index) => {
    const previous = positions[index - 1] ?? row;
    const next = positions[index + 1] ?? row;
    return row.map((value, column) => f32(f32(previous[column]! + value) + next[column]!) / 3);
  });
  const result = new Float32Array(positions.length * FEATURE_WIDTH);
  smoothed.forEach((row, index) => {
    const offset = index * FEATURE_WIDTH;
    result.set(row, offset);
    const previous = smoothed[index - 1] ?? row;
    const next = smoothed[index + 1] ?? row;
    const steps = index === 0 || index === positions.length - 1 ? 1 : 2;
    for (let column = 0; column < POSITION_WIDTH; column++) {
      result[offset + POSITION_WIDTH + column] = (next[column]! - previous[column]!) / steps;
    }
  });
  return result;
}

function standardizeColumns(values: Float32Array, plan: DesktopPlan): void {
  // Match NumPy's float32 accumulation, including on nearly constant channels.
  for (let column = 0; column < FEATURE_WIDTH; column++) {
    let sum = 0;
    for (let i = column; i < values.length; i += FEATURE_WIDTH) sum = f32(sum + values[i]!);
    const mean = f32(sum / plan.sequence_length);
    let squared = 0;
    for (let i = column; i < values.length; i += FEATURE_WIDTH) {
      const difference = f32(values[i]! - mean);
      values[i] = difference;
      squared = f32(squared + f32(difference * difference));
    }
    const std = f32(Math.sqrt(f32(squared / plan.sequence_length)));
    const divisor = f32(std + f32(plan.zscore_epsilon));
    for (let i = column; i < values.length; i += FEATURE_WIDTH) values[i] = values[i]! / divisor;
  }
}

/** The version is a property of the checkpoint. Tensor shape alone cannot identify it. */
export function preprocessDesktop(
  frames: readonly CandidateFrame[],
  version: DesktopVersion,
): Float32Array {
  return desktopFeatures(observedPositions(frames), version);
}

export interface ReplayFrame {
  readonly seq: number;
  readonly timeUs: number;
  readonly xyz: readonly number[] | null;
}

// Consume exactly the selected observations. There is no need to recreate tracker
// output (handedness, missing frames, world landmarks) from image coordinates.
export function preprocessDesktopReplay(
  frames: readonly ReplayFrame[],
  preprocessing: unknown,
  version: DesktopVersion,
): Float32Array {
  if (!exactJson(preprocessing, plans[version]))
    throw new Error("comparison.preprocessing.invalid");
  const positions = frames.map(({ seq, timeUs, xyz }, i) => {
    const previous = frames[i - 1];
    if (
      !Number.isSafeInteger(seq) ||
      seq <= (previous?.seq ?? -1) ||
      !Number.isSafeInteger(timeUs) ||
      timeUs <= (previous?.timeUs ?? -1)
    )
      throw new Error("desktop.preprocessing.invalid_timeline");
    if (xyz?.length !== POSITION_WIDTH || !xyz.every(Number.isFinite))
      throw new Error("desktop.preprocessing.invalid_landmarks");
    const row = Float32Array.from(xyz);
    if (!row.every(Number.isFinite)) throw new Error("desktop.preprocessing.invalid_landmarks");
    return row;
  });
  return desktopFeatures(positions, version);
}

function desktopFeatures(
  observations: readonly Float32Array[],
  version: DesktopVersion,
): Float32Array {
  if (version !== "v1" && version !== "v2")
    throw new Error("desktop.preprocessing.invalid_version");
  const plan = plans[version];
  if (plan.format !== "signlab-desktop-preprocessing/" + version.slice(1)) {
    throw new Error("desktop.preprocessing.invalid_version");
  }
  if (observations.length < plan.minimum_observed_frames) {
    throw new Error("desktop.preprocessing.too_short");
  }
  const positions = normalizedPositions(observations, version);
  const values = positionsAndVelocity(positions);
  standardizeColumns(values, plan);
  if (!values.every(Number.isFinite)) throw new Error("desktop.preprocessing.invalid_features");
  return values;
}
