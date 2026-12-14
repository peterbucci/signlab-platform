import plan from "../../resources/desktop-pos-vel-30-v1.json";
import type { CandidateFrame } from "./candidatePreprocessing";

const LANDMARK_COUNT = 21;
const POSITION_WIDTH = LANDMARK_COUNT * 3;
const FEATURE_WIDTH = POSITION_WIDTH * 2;
const FRAMES = plan.sequence_length;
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
  return count >= plan.minimum_observed_frames ? null : "too_short";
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
    points.forEach(({ x, y, z }, index) => {
      row[index * 3] = x;
      row[index * 3 + 1] = y;
      row[index * 3 + 2] = z;
    });
    if (!row.every(Number.isFinite)) throw new Error("desktop.preprocessing.invalid_landmarks");
    positions.push(row);
  }
  if (!positions.length) throw new Error("desktop.preprocessing.empty_segment");
  return positions;
}

function subtractWrist(row: Float32Array): void {
  // Match np.repeat(wrist, 21, axis=1) in BOTH original transforms. This gives
  // blocks of 21 x, 21 y and 21 z values, even though the input interleaves XYZ.
  const wrist = row.slice(0, 3);
  for (let column = 0; column < POSITION_WIDTH; column++) {
    row[column] = row[column]! - wrist[Math.floor(column / LANDMARK_COUNT)]!;
  }
}

function normalizedPositions(observations: readonly Float32Array[]): Float32Array[] {
  const last = observations.length - 1;
  return Array.from({ length: FRAMES }, (_, index) => {
    // Live resample_sequence uses float32 linspace indices and np.interp before
    // the plan runs. Its second resampling step is an identity at 30 frames.
    const time = f32(index * (last / (FRAMES - 1)));
    const lower = Math.floor(time);
    const left = observations[lower]!;
    const right = observations[Math.ceil(time)]!;
    const row = left.map((value, column) => value + (right[column]! - value) * (time - lower));
    subtractWrist(row);
    let distanceSquared = 0;
    for (let axis = 0; axis < 3; axis++) {
      const delta = f32(row[plan.reference_landmark * 3 + axis]! - row[axis]!);
      distanceSquared = f32(distanceSquared + f32(delta * delta));
    }
    const scale = Math.max(f32(Math.sqrt(distanceSquared)), f32(plan.minimum_hand_scale));
    subtractWrist(row);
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
  const result = new Float32Array(FRAMES * FEATURE_WIDTH);
  smoothed.forEach((row, index) => {
    const offset = index * FEATURE_WIDTH;
    result.set(row, offset);
    const previous = smoothed[index - 1] ?? row;
    const next = smoothed[index + 1] ?? row;
    const steps = index === 0 || index === FRAMES - 1 ? 1 : 2;
    for (let column = 0; column < POSITION_WIDTH; column++) {
      result[offset + POSITION_WIDTH + column] = (next[column]! - previous[column]!) / steps;
    }
  });
  return result;
}

function standardizeColumns(values: Float32Array): void {
  // Match NumPy's float32 accumulation, including on nearly constant channels.
  for (let column = 0; column < FEATURE_WIDTH; column++) {
    let sum = 0;
    for (let i = column; i < values.length; i += FEATURE_WIDTH) sum = f32(sum + values[i]!);
    const mean = f32(sum / FRAMES);
    let squared = 0;
    for (let i = column; i < values.length; i += FEATURE_WIDTH) {
      const difference = f32(values[i]! - mean);
      values[i] = difference;
      squared = f32(squared + f32(difference * difference));
    }
    const std = f32(Math.sqrt(f32(squared / FRAMES)));
    const divisor = f32(std + f32(plan.zscore_epsilon));
    for (let i = column; i < values.length; i += FEATURE_WIDTH) values[i] = values[i]! / divisor;
  }
}

/** Reproduce the desktop pos_vel_handscale_smooth_30f live plan for run 459. */
export function preprocessDesktop(frames: readonly CandidateFrame[]): Float32Array {
  const positions = normalizedPositions(observedPositions(frames));
  const values = positionsAndVelocity(positions);
  standardizeColumns(values);
  if (!values.every(Number.isFinite)) throw new Error("desktop.preprocessing.invalid_features");
  return values;
}
