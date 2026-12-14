import candidateEventConfig from "../../resources/candidate-event-detector-v1.json";
import qualityPolicy from "../../resources/landmark-quality-policy-1.default.json";
import liveDetection from "../../resources/live-detection-v1.json";

import type { HandSlot, LandmarkFrameMessage, LandmarkPoint } from "../landmarks/protocol";
import { HAND_TRACKING_CONFIG, handTransitionCost } from "../landmarks/tracking";
import type { VerifiedModelBundle } from "../modelBundle/modelBundleSession";

const PALM_LANDMARK_INDICES = [0, 5, 9, 17] as const;
const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;
const COORDINATE_QUANTIZATION = 1_000_000;
const PPM = 1_000_000;
const CURRENT_SEGMENTER_SHA256 =
  "sha256:0443badf68d34347a00096682cf049b6f49b5253c12e47bf61b068a597aa162d";

export type CandidateEventState = "inactive" | "arming" | "recording" | "finalizing" | "cooldown";
export type CandidateTerminationReason = "settled" | "signal_gap" | "max_duration" | "stream_end";
type DetectionMode = "reference" | "live";

export interface CandidateObservation {
  readonly timestampUs: number;
  readonly handPresent: boolean;
  readonly qualityOk: boolean;
  readonly motionQ: number;
}

export interface CandidateEvent {
  readonly firstFrameIndex: number;
  readonly lastFrameIndex: number;
  readonly firstTimestampUs: number;
  readonly lastTimestampUs: number;
  readonly terminationReason: CandidateTerminationReason;
  /** The verified bundle segmenter, before any local live adjustments. */
  readonly configSha256: string;
  readonly livePolicyId?: string;
}

export type CandidateSourceFrame = Pick<
  LandmarkFrameMessage,
  "relativeTimestampUs" | "valid" | "hands"
>;

type Boundary = readonly [frameIndex: number, timestampUs: number];
type CandidateEventBundle = Pick<VerifiedModelBundle, "manifest" | "bytesByRole">;

function fail(code: string): never {
  throw new Error(code);
}

const isSafeNonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function validateConfig(value: unknown): Readonly<typeof candidateEventConfig> {
  if (JSON.stringify(value) !== JSON.stringify(candidateEventConfig)) {
    return fail("candidate.events.invalid_config");
  }
  return Object.freeze({ ...candidateEventConfig });
}

function validateObservation(value: CandidateObservation): void {
  if (
    !isSafeNonnegative(value.timestampUs) ||
    typeof value.handPresent !== "boolean" ||
    typeof value.qualityOk !== "boolean" ||
    !isSafeNonnegative(value.motionQ)
  ) {
    fail("candidate.events.invalid_observation");
  }
}

function roundHalfEven(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}

function palmCentroidQ(points: readonly LandmarkPoint[]): readonly [number, number] {
  if (points.length <= PALM_LANDMARK_INDICES.at(-1)!) {
    return fail("candidate.events.invalid_landmarks");
  }
  const coordinates = PALM_LANDMARK_INDICES.map((index) => points[index]);
  if (
    coordinates.some((point) => point === undefined || ![point.x, point.y].every(Number.isFinite))
  ) {
    return fail("candidate.events.invalid_landmarks");
  }
  const quantize = (axis: "x" | "y") =>
    roundHalfEven(
      (coordinates.reduce((total, point) => total + point![axis], 0) * COORDINATE_QUANTIZATION) / 4,
    );
  return [quantize("x"), quantize("y")];
}

// Use the second-largest displacement so one mistracked fingertip cannot start a
// gesture. Subtract palm translation before comparing the two motion signals.
function fingerMotionQ(
  points: readonly LandmarkPoint[],
  previous: readonly LandmarkPoint[],
  palmDxQ: number,
  palmDyQ: number,
): number {
  let largest = 0;
  let second = 0;
  for (const index of FINGERTIP_INDICES) {
    const tip = points[index];
    const prior = previous[index];
    if (!tip || !prior) return fail("candidate.events.invalid_landmarks");
    const dx = (tip.x - prior.x) * COORDINATE_QUANTIZATION - palmDxQ;
    const dy = (tip.y - prior.y) * COORDINATE_QUANTIZATION - palmDyQ;
    const distance = roundHalfEven(Math.abs(dx) + Math.abs(dy));
    if (!isSafeNonnegative(distance)) return fail("candidate.events.invalid_landmarks");
    second = Math.max(second, Math.min(largest, distance));
    largest = Math.max(largest, distance);
  }
  return second <= liveDetection.fingertip_noise_floor_q ? 0 : second;
}

/** Project landmark-worker frames into the runtime-neutral Python detector contract. */
export class CandidateObservationProjector {
  private previous: Array<{
    readonly point: readonly [number, number];
    readonly landmarks: readonly LandmarkPoint[];
    readonly timestampUs: number;
    readonly identity: HandSlot["handedness"];
    moving: boolean;
    missing: number;
  } | null> = [null, null];
  private lastTimestampUs: number | null = null;

  constructor(private readonly mode: DetectionMode = "reference") {}

  project(frame: CandidateSourceFrame): CandidateObservation {
    const timestampUs = frame.relativeTimestampUs;
    if (
      !isSafeNonnegative(timestampUs) ||
      (this.lastTimestampUs !== null && timestampUs <= this.lastTimestampUs)
    ) {
      return fail("candidate.events.timestamps_not_increasing");
    }
    this.lastTimestampUs = timestampUs;
    if (!frame.valid) {
      if (this.mode === "live") this.previous.fill(null);
      return Object.freeze({ timestampUs, handPresent: false, qualityOk: false, motionQ: 0 });
    }

    const speeds: number[] = [];
    frame.hands.forEach((hand, slotIndex) => {
      const prior = this.previous[slotIndex];
      const other = frame.hands[1 - slotIndex]!;
      if (!hand.present) {
        // A brief hand dropout is not evidence that a sign has settled. Preserve
        // a moving baseline only. Re-entry after rest must not start a sign.
        if (
          this.mode === "live" &&
          prior?.moving &&
          prior.identity !== null &&
          (!other.present || other.handedness !== prior.identity) &&
          prior.missing < qualityPolicy.max_interpolated_missing_frames &&
          timestampUs - prior.timestampUs < qualityPolicy.max_interpolation_bridge_us
        ) {
          prior.missing++;
          return;
        }
        this.previous[slotIndex] = null;
        return;
      }
      const landmarks = hand.imageLandmarks;
      if (!landmarks) return fail("candidate.events.invalid_landmarks");
      const point = palmCentroidQ(landmarks);
      const identity =
        hand.trackingId === hand.slotId &&
        hand.handednessConfidence !== null &&
        hand.handednessConfidence * PPM >= qualityPolicy.handedness_confidence_diagnostic_ppm &&
        (!other.present || other.handedness !== hand.handedness)
          ? hand.handedness
          : null;
      const current = { point, landmarks, timestampUs, identity, moving: false, missing: 0 };
      this.previous[slotIndex] = current;
      if (prior === null || prior === undefined) return;
      const elapsedUs = timestampUs - prior.timestampUs;
      if (
        prior.missing > 0 &&
        (identity !== prior.identity ||
          elapsedUs > qualityPolicy.max_interpolation_bridge_us ||
          handTransitionCost(prior.landmarks, landmarks) > HAND_TRACKING_CONFIG.maxSpatialCost)
      )
        return;
      const dx = point[0] - prior.point[0];
      const dy = point[1] - prior.point[1];
      const fingersQ = this.mode === "live" ? fingerMotionQ(landmarks, prior.landmarks, dx, dy) : 0;
      const distanceQ = Math.max(Math.abs(dx) + Math.abs(dy), fingersQ);
      const speed = Math.floor((distanceQ * PPM + Math.floor(elapsedUs / 2)) / elapsedUs);
      if (!isSafeNonnegative(speed)) fail("candidate.events.invalid_motion");
      current.moving =
        speed > candidateEventConfig.stop_motion_q &&
        speed <= candidateEventConfig.maximum_motion_q;
      speeds.push(speed);
    });
    return Object.freeze({
      timestampUs,
      handPresent: frame.hands.some((hand) => hand.present),
      qualityOk: true,
      motionQ: Math.max(0, ...speeds),
    });
  }

  reset(): void {
    this.previous = [null, null];
    this.lastTimestampUs = null;
  }
}

/** The Python state machine is the reference. Live sessions opt into local timing. */
export class CandidateEventDetector {
  readonly config: Readonly<typeof candidateEventConfig>;
  readonly configSha256: string;
  private stateValue: CandidateEventState = "inactive";
  private nextIndex = 0;
  private lastTimestampUs: number | null = null;
  private smoothedMotionQ: number | null = null;
  private preRoll: Boundary[] = [];
  private armSinceUs: number | null = null;
  private eventStart: Boundary | null = null;
  private lastUsable: Boundary | null = null;
  private lastActive: Boundary | null = null;
  private quietSinceUs: number | null = null;
  private gapFrames = 0;
  private cooldownQuietSinceUs: number | null = null;
  private finished = false;

  constructor(
    config: unknown,
    configSha256: string,
    private readonly mode: DetectionMode = "reference",
  ) {
    this.config = validateConfig(config);
    if (configSha256 !== CURRENT_SEGMENTER_SHA256) {
      fail("candidate.events.invalid_config_identity");
    }
    this.configSha256 = configSha256;
  }

  get state(): CandidateEventState {
    return this.stateValue;
  }

  // A missing camera interval can hide the end of a sign. Require the configured
  // quiet period before rearming, preserving frame indices and the input clock.
  interrupt(): void {
    if (this.finished) fail("candidate.events.stream_finished");
    this.resetState("cooldown", true);
  }

  push(observation: CandidateObservation): CandidateEvent | null {
    if (this.finished) fail("candidate.events.stream_finished");
    validateObservation(observation);
    if (this.lastTimestampUs !== null && observation.timestampUs <= this.lastTimestampUs) {
      fail("candidate.events.timestamps_not_increasing");
    }
    const index = this.nextIndex++;
    this.lastTimestampUs = observation.timestampUs;
    const usable = this.updateMotion(observation);
    if (this.stateValue === "inactive") this.consumeInactive(observation, index, usable);
    else if (this.stateValue === "arming") this.consumeArming(observation, index, usable);
    else if (this.stateValue === "recording" || this.stateValue === "finalizing") {
      return this.consumeActive(observation, index, usable);
    } else this.consumeCooldown(observation, usable);
    return null;
  }

  finish(): CandidateEvent | null {
    if (this.finished) return null;
    this.finished = true;
    let event: CandidateEvent | null = null;
    if (
      (this.stateValue === "recording" || this.stateValue === "finalizing") &&
      this.lastUsable !== null
    ) {
      const end = this.stateValue === "finalizing" ? this.lastActive : this.lastUsable;
      if (end !== null) event = this.buildEvent(end, "stream_end");
    }
    this.resetState("inactive", true);
    return event;
  }

  private updateMotion(observation: CandidateObservation): boolean {
    const usable =
      observation.handPresent &&
      observation.qualityOk &&
      observation.motionQ <= this.config.maximum_motion_q;
    if (usable) {
      const alpha = this.timing.smoothing_alpha_ppm;
      this.smoothedMotionQ =
        this.smoothedMotionQ === null
          ? observation.motionQ
          : Math.floor(
              (alpha * observation.motionQ +
                (PPM - alpha) * this.smoothedMotionQ +
                Math.floor(PPM / 2)) /
                PPM,
            );
    }
    return usable;
  }

  private get timing() {
    return this.mode === "live" ? liveDetection : this.config;
  }

  private consumeInactive(observation: CandidateObservation, index: number, usable: boolean): void {
    if (!usable) {
      if (!observation.handPresent) {
        this.preRoll = [];
        this.lastUsable = null;
        this.smoothedMotionQ = null;
      }
      return;
    }
    const current: Boundary = [index, observation.timestampUs];
    if (
      this.lastUsable !== null &&
      observation.timestampUs - this.lastUsable[1] > this.config.maximum_gap_us
    ) {
      this.preRoll = [current];
      this.smoothedMotionQ = 0;
      this.lastUsable = current;
      return;
    }
    this.lastUsable = current;
    this.preRoll.push(current);
    while (observation.timestampUs - this.preRoll[0]![1] > this.config.pre_roll_us) {
      this.preRoll.shift();
    }
    if (this.motionAtLeast(this.config.start_motion_q)) {
      this.eventStart = this.preRoll[0]!;
      this.armSinceUs = observation.timestampUs;
      this.gapFrames = 0;
      this.stateValue = "arming";
    }
  }

  private consumeArming(observation: CandidateObservation, index: number, usable: boolean): void {
    if (!usable) {
      this.gapFrames += 1;
      if (this.hardGap(observation.timestampUs)) this.resetState("inactive", true);
      return;
    }
    if (this.hardGap(observation.timestampUs)) {
      this.resetState("inactive", true);
      return;
    }
    this.gapFrames = 0;
    if (this.motionAtMost(this.config.stop_motion_q)) {
      this.resetState("inactive", true);
      return;
    }
    if (this.armSinceUs === null || this.eventStart === null) {
      fail("candidate.events.internal_state");
    }
    this.lastUsable = [index, observation.timestampUs];
    if (observation.timestampUs - this.armSinceUs >= this.config.arming_duration_us) {
      this.lastActive = this.lastUsable;
      this.stateValue = "recording";
    }
  }

  private consumeActive(
    observation: CandidateObservation,
    index: number,
    usable: boolean,
  ): CandidateEvent | null {
    if (this.eventStart === null || this.lastUsable === null) {
      return fail("candidate.events.internal_state");
    }
    const deadlineUs = this.eventStart[1] + this.config.maximum_event_duration_us;
    if (!usable) {
      this.gapFrames += 1;
      if (this.hardGap(observation.timestampUs)) {
        return this.terminate(this.lastUsable, "signal_gap", observation, usable);
      }
      if (observation.timestampUs > deadlineUs) {
        return this.terminate(this.lastUsable, "max_duration", observation, usable);
      }
      return null;
    }
    if (this.hardGap(observation.timestampUs)) {
      return this.terminate(this.lastUsable, "signal_gap", observation, usable);
    }
    if (observation.timestampUs > deadlineUs) {
      return this.terminate(this.lastUsable, "max_duration", observation, usable);
    }
    this.gapFrames = 0;
    const current: Boundary = [index, observation.timestampUs];
    const previous = this.lastUsable;
    this.lastUsable = current;
    if (observation.timestampUs === deadlineUs) {
      return this.terminate(current, "max_duration", observation, usable);
    }
    if (this.stateValue === "recording") {
      if (this.motionAtMost(this.config.stop_motion_q)) {
        this.quietSinceUs = observation.timestampUs;
        this.stateValue = "finalizing";
      } else this.lastActive = current;
      return null;
    }
    if (this.quietSinceUs === null || this.lastActive === null) {
      return fail("candidate.events.internal_state");
    }
    if (observation.timestampUs - this.quietSinceUs >= this.timing.finalization_duration_us) {
      if (this.mode === "live") {
        // Settling already supplied quiet. Keep the last still sample as pre-roll
        // and let this very frame start the next gesture, even at the deadline.
        const event = this.buildEvent(this.lastActive, "settled");
        this.resetState("inactive");
        this.preRoll.push(previous);
        this.consumeInactive(observation, index, usable);
        return event;
      }
      return this.terminate(this.lastActive, "settled", observation, usable);
    }
    if (this.motionAtLeast(this.config.start_motion_q)) {
      this.lastActive = current;
      this.quietSinceUs = null;
      this.stateValue = "recording";
    }
    return null;
  }

  private consumeCooldown(observation: CandidateObservation, usable: boolean): void {
    const stableQuiet =
      observation.qualityOk &&
      (!observation.handPresent || (usable && this.motionAtMost(this.config.stop_motion_q)));
    if (!stableQuiet) {
      this.cooldownQuietSinceUs = null;
      return;
    }
    this.cooldownQuietSinceUs ??= observation.timestampUs;
    if (observation.timestampUs - this.cooldownQuietSinceUs >= this.config.cooldown_duration_us) {
      this.resetState("inactive", true);
    }
  }

  private hardGap(timestampUs: number): boolean {
    const reference = this.lastUsable ?? this.eventStart;
    return (
      reference === null ||
      this.gapFrames > this.config.maximum_gap_frames ||
      timestampUs - reference[1] > this.config.maximum_gap_us
    );
  }

  private motionAtLeast(threshold: number): boolean {
    return this.smoothedMotionQ !== null && this.smoothedMotionQ >= threshold;
  }

  private motionAtMost(threshold: number): boolean {
    return this.smoothedMotionQ !== null && this.smoothedMotionQ <= threshold;
  }

  private terminate(
    end: Boundary,
    reason: CandidateTerminationReason,
    observation: CandidateObservation,
    usable: boolean,
  ): CandidateEvent | null {
    const event = this.buildEvent(end, reason);
    this.resetState("cooldown");
    if (
      observation.qualityOk &&
      (!observation.handPresent || (usable && this.motionAtMost(this.config.stop_motion_q)))
    ) {
      this.cooldownQuietSinceUs = observation.timestampUs;
    }
    return event;
  }

  private buildEvent(end: Boundary, reason: CandidateTerminationReason): CandidateEvent | null {
    if (this.eventStart === null) return fail("candidate.events.internal_state");
    if (end[1] - this.eventStart[1] < this.config.minimum_event_duration_us) return null;
    return Object.freeze({
      firstFrameIndex: this.eventStart[0],
      lastFrameIndex: end[0],
      firstTimestampUs: this.eventStart[1],
      lastTimestampUs: end[1],
      terminationReason: reason,
      configSha256: this.configSha256,
      ...(this.mode === "live" && { livePolicyId: liveDetection.id }),
    });
  }

  private resetState(state: CandidateEventState, resetMotion = false): void {
    this.stateValue = state;
    this.preRoll = [];
    this.armSinceUs = null;
    this.eventStart = null;
    this.lastUsable = null;
    this.lastActive = null;
    this.quietSinceUs = null;
    this.gapFrames = 0;
    this.cooldownQuietSinceUs = null;
    if (resetMotion) this.smoothedMotionQ = null;
  }
}

/** Create the detector only from the segmenter already verified by the bundle loader. */
export async function createCandidateEventDetector(
  bundle: CandidateEventBundle,
  mode: DetectionMode = "reference",
): Promise<CandidateEventDetector> {
  let value: unknown;
  try {
    value = JSON.parse(await bundle.bytesByRole.segmenter.text()) as unknown;
  } catch {
    return fail("candidate.events.invalid_config");
  }
  if (
    bundle.manifest.components.segmenter_sha256 !== CURRENT_SEGMENTER_SHA256 ||
    bundle.manifest.components.quality_policy_sha256 !== candidateEventConfig.quality_policy_sha256
  ) {
    return fail("candidate.events.incompatible_config");
  }
  return new CandidateEventDetector(value, CURRENT_SEGMENTER_SHA256, mode);
}
