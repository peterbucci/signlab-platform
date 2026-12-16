import policy from "../../resources/desktop-detection-v1.json";
import overload from "../../resources/live-overload-v1.json";
import type { LandmarkFrameMessage, LandmarkPoint } from "../landmarks/protocol";
import type { CandidateEventState } from "./candidateEvents";
import { desktopRejection } from "./desktopPreprocessing";

const f32 = Math.fround;
const POINTS = 21;
const WIDTH = POINTS * 3;

// The desktop segmenter measures displacement per observed frame, not speed.
// Reproduce NumPy's float32 mean of 63 absolute differences, including its
// eight-lane summation order. Rounding can change a decision at either threshold.
export function motion(
  previous: readonly LandmarkPoint[],
  current: readonly LandmarkPoint[],
  delta: Float32Array,
): number {
  for (let i = 0; i < POINTS; i++) {
    const a = previous[i]!;
    const b = current[i]!;
    delta[i * 3] = Math.abs(f32(b.x) - f32(a.x));
    delta[i * 3 + 1] = Math.abs(f32(b.y) - f32(a.y));
    delta[i * 3 + 2] = Math.abs(f32(b.z) - f32(a.z));
  }
  const tail = WIDTH - (WIDTH % 8);
  for (let i = 8; i < tail; i++) delta[i % 8] = delta[i % 8]! + delta[i]!;
  const pair = (i: number) => f32(delta[i]! + delta[i + 1]!);
  let sum = f32(f32(pair(0) + pair(2)) + f32(pair(4) + pair(6)));
  for (let i = tail; i < WIDTH; i++) sum = f32(sum + delta[i]!);
  return f32(sum / WIDTH);
}

export interface DesktopEvent {
  readonly frames: readonly LandmarkFrameMessage[];
}

interface StepDetails {
  // No comparison (lost hand, fresh baseline or cooldown) differs from zero motion.
  motion: number | null;
  started?: boolean;
  retained: boolean;
  cooldown: boolean;
  reason?: "gap" | "invalid" | "multiple_hands" | "too_short" | "overflow";
}

export interface DesktopTrace extends Readonly<StepDetails> {
  readonly state: CandidateEventState;
  readonly finalized: boolean;
  readonly count?: number;
}

export interface DesktopFrameObserver {
  frame(frame: LandmarkFrameMessage, trace: DesktopTrace): void;
}

/** Original MotionSegmenter and LiveController frame rules for desktop run 459. */
export class DesktopEventDetector {
  private readonly delta = new Float32Array(WIDTH);
  private previous: readonly LandmarkPoint[] | null = null;
  private frames: LandmarkFrameMessage[] = [];
  private moving = 0;
  private still = 0;
  private cooldown = 0;

  get state(): CandidateEventState {
    if (this.cooldown > 0) return "cooldown";
    if (this.frames.length > 0) return this.still > 0 ? "finalizing" : "recording";
    return this.moving > 0 ? "arming" : "inactive";
  }

  reset(): void {
    this.previous = null;
    this.frames = [];
    this.moving = 0;
    this.still = 0;
    this.cooldown = 0;
  }

  push(
    frame: LandmarkFrameMessage,
    observer?: DesktopFrameObserver,
    gap = false,
  ): DesktopEvent | "overflow" | null {
    if (gap) this.reset();
    if (!observer) return this.advance(frame);
    // Report the real decision, including the final retained row before a reset.
    // Nothing from the observer is stored on the detector or sent to a worker.
    const details: StepDetails = { motion: null, retained: false, cooldown: false };
    if (gap) details.reason = "gap";
    const event = this.advance(frame, details);
    const accepted = event !== null && event !== "overflow";
    observer.frame(frame, {
      ...details,
      state: this.state,
      finalized: accepted,
      ...(accepted && { count: event.frames.length }),
    });
    return event;
  }

  private advance(
    frame: LandmarkFrameMessage,
    details?: StepDetails,
  ): DesktopEvent | "overflow" | null {
    if (!frame.valid || frame.hands.every((hand) => hand.present)) {
      if (details) details.reason = frame.valid ? "multiple_hands" : "invalid";
      this.reset();
      return null;
    }
    const hand = frame.hands.find((slot) => slot.present);
    const current = hand?.imageLandmarks ?? null;
    if (hand && (hand.detectorIndex !== 0 || current?.length !== POINTS)) {
      throw new Error("desktop.detection.invalid_hand");
    }
    const prior = this.previous;
    this.previous = current;
    // During cooldown the controller still updates (or clears) the baseline.
    if (this.cooldown > 0) {
      if (details) details.cooldown = true;
      this.cooldown--;
      return null;
    }
    const change = current && prior ? motion(prior, current, this.delta) : 0;
    if (details && current && prior) details.motion = change;
    if (this.frames.length === 0) {
      this.moving = change >= policy.motion_start_thresh ? this.moving + 1 : 0;
      // Only the observation that completes the start streak belongs to the clip.
      if (this.moving === policy.k_start_frames) {
        this.frames.push(frame);
        if (details) {
          details.started = true;
          details.retained = true;
        }
      }
      return null;
    }

    // A missing hand counts as still but contributes no synthetic observation.
    // A visible hand stays in the clip through the last settling frame.
    if (current) {
      if (this.frames.length >= overload.maximum_buffered_frames) {
        if (details) details.reason = "overflow";
        this.reset();
        return "overflow";
      }
      this.frames.push(frame);
      if (details) details.retained = true;
    }
    this.still = change <= policy.motion_end_thresh ? this.still + 1 : 0;
    if (this.still < policy.k_end_frames) return null;

    const frames = this.frames;
    this.reset();
    const rejection = desktopRejection(frames);
    if (rejection) {
      if (details) details.reason = rejection;
      return null;
    }
    this.cooldown = policy.segment_refractory_frames;
    return { frames };
  }
}
