import sweep from "../../resources/boundary-sweep-v1.json";
import policy from "../../resources/desktop-detection-v1.json";
import limits from "../../resources/live-overload-v1.json";
import { motion } from "../inference/desktopEvents";
import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import type { LandmarkPoint } from "../landmarks/protocol";
import {
  DiagnosticImportError,
  type DiagnosticAttempt,
  type DiagnosticExport,
} from "./diagnosticImport";

type Frame = DiagnosticAttempt["frames"][number];

const live = {
  id: "live",
  preRoll: 0,
  start: policy.motion_start_thresh,
  end: policy.motion_end_thresh,
  startFrames: policy.k_start_frames,
  settleFrames: policy.k_end_frames,
  cooldown: policy.segment_refractory_frames,
  pauseFrames: 0,
};

export type Recipe = Readonly<typeof live>;
export const sweepVersion = sweep.format;
// Fixed one-factor sweep. No settings or search dimensions come from a recording.
export const recipes: readonly Recipe[] = [
  live,
  ...sweep.variants.map((variant) => ({ ...live, ...variant })),
];

export interface DetectedClip {
  first: number;
  trigger: number;
  lastMotion: number;
  last: number;
  finalized: number;
  waitUs: number;
  inputSeq: number[];
}

function points(xyz: number[]): LandmarkPoint[] {
  return Array.from({ length: 21 }, (_, i) => ({
    x: xyz[3 * i]!,
    y: xyz[3 * i + 1]!,
    z: xyz[3 * i + 2]!,
    presence: null,
    visibility: null,
  }));
}

// This offline simulation receives observations only. Prompt labels, timings, saved
// motion scores and original clip membership never decide when a clip starts or ends.
class Segmenter {
  private readonly delta = new Float32Array(63);
  private previous?: LandmarkPoint[];
  private history: number[] = [];
  private cooldown = 0;
  private moving = 0;
  private active?: {
    trigger: number;
    lastMotion: Frame;
    inputSeq: number[];
    quiet: number;
    pending: number[];
  };

  constructor(private readonly recipe: Recipe) {}

  get trigger() {
    return this.active?.trigger;
  }

  get state() {
    if (this.cooldown) return "cooldown";
    if (this.active) return this.active.quiet ? "finalizing" : "recording";
    return this.moving ? "arming" : "inactive";
  }

  reset() {
    this.previous = undefined;
    this.history = [];
    this.cooldown = 0;
    this.moving = 0;
    this.active = undefined;
  }

  push(frame: Frame) {
    const { xyz, seq } = frame;
    const current = xyz ? points(xyz) : undefined;
    const previous = this.previous;
    this.previous = current;
    const step = {
      retained: false,
      cooldown: this.cooldown > 0,
      change: 0,
      clip: null as DetectedClip | null,
      overflow: false,
    };
    if (previous && current) step.change = motion(previous, current, this.delta);
    if (!Number.isFinite(step.change))
      throw new DiagnosticImportError("Invalid diagnostic motion.");
    if (this.cooldown) {
      this.cooldown--;
      return step;
    }
    const r = this.recipe;
    const active = this.active;
    if (!active) {
      this.moving = step.change >= r.start ? this.moving + 1 : 0;
      if (this.moving === r.startFrames) {
        this.active = {
          trigger: seq,
          lastMotion: frame,
          inputSeq: [...this.history, seq],
          quiet: 0,
          pending: [],
        };
        step.retained = true;
      } else if (!current) this.history = [];
      else if (r.preRoll) {
        this.history.push(seq);
        if (this.history.length > r.preRoll) this.history.shift();
      }
      return step;
    }

    // After the normal quiet tail, a bridge waits a bounded number of additional
    // frames for renewed motion. Keep those inputs only if the gesture resumes.
    const waiting = active.quiet >= r.settleFrames;
    const moving = waiting ? step.change >= r.start : step.change > r.end;
    if (moving) {
      active.lastMotion = frame;
      active.inputSeq.push(...active.pending);
      active.pending = [];
      active.quiet = 0;
    } else active.quiet++;
    if (current) {
      if (waiting && !moving) active.pending.push(seq);
      else {
        active.inputSeq.push(seq);
        step.retained = true;
      }
    }
    const { trigger, inputSeq, lastMotion } = active;
    if (inputSeq.length > limits.maximum_buffered_frames) {
      step.overflow = true;
      this.reset();
    } else if (active.quiet >= r.settleFrames + r.pauseFrames) {
      this.reset();
      if (inputSeq.length >= liveDesktopPlan.minimum_observed_frames) {
        this.cooldown = r.cooldown;
        step.clip = {
          first: inputSeq[0]!,
          trigger,
          lastMotion: lastMotion.seq,
          last: inputSeq.at(-1)!,
          finalized: seq,
          waitUs: frame.timeUs - lastMotion.timeUs,
          inputSeq,
        };
      }
    }
    return step;
  }
}

export type TimelineExclusion =
  | "truncated"
  | "noFrames"
  | "insufficientHistory"
  | "incompleteTimeline"
  | "unfinished"
  | "overflow";

// parseDiagnostics has checked identical shared samples, ordering, and the declared
// policy. Replay the union once. A skipped camera callback is not a missing review
// window when the recorded gap still reaches the previous processed observation.
export function replayTimeline(data: DiagnosticExport, recipe: Recipe) {
  const unique = new Map<number, Frame>();
  for (const attempt of data.attempts)
    for (const frame of attempt.frames) unique.set(frame.seq, frame);
  const frames = new Map([...unique].sort(([a], [b]) => a - b));
  const clips: DetectedClip[] = [];
  const exclusions = new Map<number, TimelineExclusion>();
  const mismatches = new Set<number>();
  const detector = new Segmenter(recipe);
  let previous: Frame | undefined;
  let warmup = 0;
  // An unknown incoming clip must have time to settle and clear cooldown before
  // we can trust any new trigger, including all of its pre-roll.
  const quietRequired =
    1 + recipe.settleFrames + recipe.pauseFrames + recipe.cooldown + recipe.preRoll;
  for (const frame of frames.values()) {
    const { seq, gapUs, timeUs } = frame;
    const resumed = gapUs === null;
    const omitted = !resumed && (!previous || gapUs !== timeUs - previous.timeUs);
    // A shorter recorded gap can hide processed frames between saved windows.
    // It cannot do so between adjacent IDs, or reach behind a known observation.
    if (omitted && previous && (gapUs > timeUs - previous.timeUs || seq === previous.seq + 1))
      throw new DiagnosticImportError("Invalid diagnostic source continuity.");
    const gap = gapUs !== null && gapUs > data.maximumGapUs;
    if (resumed || omitted) {
      if (detector.trigger !== undefined && !warmup) exclusions.set(detector.trigger, "unfinished");
      detector.reset();
      // A checkpoint clears the live detector. At initial opt-in the camera may
      // already have been recording. In that case require observable quiet first.
      const lateStart =
        !previous && (frame.state !== "inactive" || frame.cooldown || frame.retained);
      warmup = omitted || lateStart ? quietRequired : 0;
    }
    previous = frame;
    if (gap || frame.reset) {
      if (!gap && frame.xyz && detector.trigger !== undefined)
        exclusions.set(detector.trigger, "incompleteTimeline");
      detector.reset();
      warmup = 0;
    }
    // A valid observation after a long source gap primes the new motion baseline.
    // An extraction failure instead clears it altogether.
    if (frame.reset && !gap) {
      if (frame.state !== "inactive" || frame.cooldown || frame.retained) mismatches.add(seq);
      continue;
    }
    const trigger = detector.trigger;
    const step = detector.push(frame);
    if (step.overflow) exclusions.set(trigger!, "overflow");
    if (warmup) {
      exclusions.set(seq, "insufficientHistory");
      warmup = step.change <= recipe.end ? warmup - 1 : quietRequired;
      continue;
    }
    if (step.clip) clips.push(step.clip);
    if (
      (gap && !frame.reset) ||
      frame.state !== detector.state ||
      frame.retained !== step.retained ||
      frame.cooldown !== step.cooldown
    )
      mismatches.add(seq);
  }
  if (detector.trigger !== undefined && !warmup) exclusions.set(detector.trigger, "unfinished");

  return {
    clips,
    frames,
    exclusion(attempt: DiagnosticAttempt): TimelineExclusion | null {
      if (attempt.truncated) return "truncated";
      let observed = false;
      for (const frame of attempt.frames) {
        if (frame.seq < attempt.first || frame.seq > attempt.last) continue;
        observed = true;
        const failure = exclusions.get(frame.seq);
        if (failure) return failure;
      }
      if (!observed) return "noFrames";
      if (attempt.clips.some((c) => c.inPrompt && c.inputComplete === false))
        return "incompleteTimeline";
      return null;
    },
    traceMismatches(attempt: DiagnosticAttempt) {
      const through = Math.max(
        attempt.last,
        ...attempt.clips.filter((c) => c.inPrompt).map((c) => c.finalized),
      );
      return attempt.frames.filter(
        (f) => f.seq >= attempt.first && f.seq <= through && mismatches.has(f.seq),
      ).length;
    },
  };
}
