import policy from "../../resources/desktop-detection-v1.json";
import type { CandidateInferenceResult } from "../inference/candidateInferenceProtocol";
import type { DesktopTrace } from "../inference/desktopEvents";
import type { LandmarkFrameMessage } from "../landmarks/protocol";
import type { DesktopObserver } from "../live/liveRecognitionSession";
import type { ModelId } from "../modelBundle/comparisonModels";
import type { TimingEvent } from "../performance/timing";
import {
  findings,
  type ReviewAttempt,
  type ReviewFrame,
  type ReviewClip,
  type ReviewPrediction,
} from "./attemptReview";
import { actionMs, finishMs, gestures, prepareMs, rounds, type Cue } from "./guidedTest";

// Allow up to twice the requested cadence. Cap each phase independently so a fast
// camera or stalled prompt timer can't exhaust the next attempt's budget.
const maxAttempts = rounds * (gestures.length + 1);
const maxActionFrames = Math.ceil((actionMs * 60) / 1000);
const maxContextFrames = Math.ceil((prepareMs * 60) / 1000);
const discard = {
  invalid: "invalid frame",
  gap: "timestamp gap",
  too_short: "too short",
  multiple_hands: "multiple hands",
  overflow: "frame limit",
};

interface Sample extends ReviewFrame {
  markers: string[];
  discardReason?: ReviewFrame["discardReason"];
}
interface Window {
  number: number;
  cue: Cue;
  first: number;
  last: number;
  truncated: boolean;
}
interface Clip extends Omit<ReviewClip, "inPrompt"> {
  status: ReviewClip["status"];
  predictions: ReviewPrediction[];
}

function coordinates(frame: LandmarkFrameMessage) {
  if (!frame.valid) return null;
  const hand = frame.hands.find((h) => h.present && h.detectorIndex === 0);
  const points = hand?.imageLandmarks;
  if (points?.length !== 21) return null;
  const values = new Float32Array(63);
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    values[3 * i] = p.x;
    values[3 * i + 1] = p.y;
    values[3 * i + 2] = p.z;
  }
  return values;
}

function markFrame(sample: Sample, prev: Sample | undefined, trace: DesktopTrace) {
  const { markers, motion } = sample;
  if (prev?.xyz && !sample.xyz) markers.push("Hand lost");
  if (prev && !prev.xyz && sample.xyz) markers.push("Hand acquired");
  if (motion !== null) {
    if (motion >= policy.motion_start_thresh && (prev?.motion ?? 0) < policy.motion_start_thresh)
      markers.push("Above start threshold");
    if (motion <= policy.motion_end_thresh && (prev?.motion ?? 0) > policy.motion_end_thresh)
      markers.push("Below end threshold");
  }
  if (trace.state === "arming" && prev?.state !== "arming") markers.push("Arming");
  if (trace.state === "finalizing" && prev?.state !== "finalizing") markers.push("Settling");
  if (trace.cooldown && !prev?.cooldown) markers.push("Cooldown");
  if (trace.reason && trace.reason !== "too_short")
    markers.push("Reset · " + discard[trace.reason]);
  if (trace.finalized) markers.push("Finalized");
}

// Owned by the accuracy route only. No video, worker messages, raw result objects
// or landmarks enter the score report. The same sample can appear in two windows.
export class DiagnosticCapture implements DesktopObserver {
  private samples: Sample[] = [];
  private windows: Window[] = [];
  private current?: Window;
  private startSeq = Infinity;
  private phaseFrames = 0;
  private clipped = false;
  private tail?: Sample;
  private segmentStart?: Sample;
  private count = 0;
  private clips: Clip[] = [];
  private pending?: Clip;
  private requests = new Map<number, Clip>();
  private review: ReviewAttempt[] = [];

  constructor(private readonly models: readonly ModelId[]) {}

  get attempts(): readonly ReviewAttempt[] {
    return this.review;
  }

  begin(first: number) {
    this.clear();
    this.resume(first);
  }

  resume(first: number) {
    this.startSeq = first;
  }

  open(cue: Cue, first: number, number: number) {
    if (this.review.length + this.windows.length >= maxAttempts) return;
    this.current = { number, cue, first, last: Infinity, truncated: this.clipped };
    this.phaseFrames = 0;
    this.clipped = false;
  }

  close(last: number) {
    if (!this.current) return;
    this.current.last = last;
    this.windows.push(this.current);
    this.current = undefined;
    this.phaseFrames = 0;
  }

  frame(frame: LandmarkFrameMessage, trace: DesktopTrace) {
    const seq = frame.frameId;
    if (seq < this.startSeq) return;
    this.count = trace.count ?? 0;
    if (this.phaseFrames++ >= (this.current ? maxActionFrames : maxContextFrames)) {
      if (this.current) this.current.truncated = true;
      else {
        this.clipped = true;
        const previous = this.windows.at(-1);
        if (previous) previous.truncated = true;
      }
      this.segmentStart = undefined;
      this.tail = undefined;
      return;
    }
    const prev = this.samples.at(-1);
    const timeUs = frame.relativeTimestampUs;
    const sample: Sample = {
      seq,
      timeUs,
      gapUs: prev ? timeUs - prev.timeUs : null,
      xyz: coordinates(frame),
      state: trace.state,
      motion: trace.motion,
      retained: trace.retained,
      cooldown: trace.cooldown,
      reset: !!trace.reason && trace.reason !== "too_short",
      discarded: !!trace.reason && (!!this.tail || trace.retained),
      markers: [],
    };
    markFrame(sample, prev, trace);
    if (trace.retained) {
      if (trace.started) {
        this.segmentStart = sample;
        sample.markers.push("Clip start");
      } else if (!this.tail) sample.markers.push("Clip already in progress");
      this.tail = sample;
    }
    if (trace.finalized || trace.reason) {
      // Rejects never emit a finalized event. Attribute them to the prompt
      // where the motion began, even if settling happened in another window.
      if (trace.reason && this.segmentStart) this.segmentStart.discardReason = trace.reason;
      this.segmentStart = undefined;
      if (this.tail) {
        this.tail.markers.push("Last retained");
        if (trace.reason) sample.markers.push("Discarded · " + discard[trace.reason]);
      }
      this.tail = undefined;
    }
    this.samples.push(sample);
  }

  record(event: TimingEvent) {
    if (!Number.isFinite(this.startSeq)) return;
    if (event.kind === "finalized") {
      this.pending = undefined;
      if (
        event.startSeq === undefined ||
        event.seq < this.startSeq ||
        this.clips.length >= maxAttempts * (maxContextFrames + maxActionFrames)
      )
        return;
      this.pending = {
        first: event.startSeq,
        last: event.endSeq,
        finalized: event.seq,
        count: this.count,
        status: "not submitted",
        predictions: [],
      };
      this.clips.push(this.pending);
    } else if (event.kind === "request" && this.pending) {
      this.pending.status = "unpresented";
      this.requests.set(event.requestId, this.pending);
      this.pending = undefined;
    } else if (event.kind === "present" || event.kind === "unpresented") {
      const clip = this.requests.get(event.requestId);
      if (clip && event.kind === "present") clip.status = "presented";
      this.requests.delete(event.requestId);
    }
  }

  result(result: CandidateInferenceResult) {
    const clip = this.requests.get(result.requestId);
    if (!clip) return;
    clip.predictions = this.models.map((modelId) => {
      const reply =
        result.comparisons?.find((row) => row.modelId === modelId) ??
        (result.bundle.id === modelId ? result : undefined);
      const target = reply?.decision.kind === "target" ? reply.decision : null;
      return {
        modelId,
        label: target?.label ?? null,
        score: target?.confidence ?? null,
        reason: reply?.reason ?? "unavailable",
      };
    });
  }

  private attempt(window: Window, index: number): ReviewAttempt {
    const { first, last } = window;
    // Sequence IDs belong to camera callbacks, so even a window without a single
    // processed frame has well-defined preparation and settling intervals.
    const previous = this.windows[index - 1]?.last ?? this.startSeq - 1;
    const next = (this.windows[index + 1] ?? this.current)?.first ?? Infinity;
    const context = this.samples.filter((f) => f.seq > previous && f.seq < next);
    const active = context.filter((f) => first <= f.seq && f.seq <= last);
    const start = active[0];
    const end = active.at(-1);
    start?.markers.push("Prompt starts");
    end?.markers.push("Prompt ends");
    const tailUs = end?.timeUs ?? context.find((f) => f.seq > last)?.timeUs;
    const frames = context.filter((f) => {
      if (f.seq < first) return !start || f.timeUs >= start.timeUs - prepareMs * 1000;
      return f.seq <= last || (tailUs !== undefined && f.timeUs <= tailUs + finishMs * 1000);
    });
    const from = frames[0]?.seq ?? first;
    const to = frames.at(-1)?.seq ?? last;
    const clips = this.clips
      .filter((c) => c.first <= to && c.finalized >= from)
      .map((c) => ({ ...c, inPrompt: first <= c.first && c.first <= last }));
    // Include the exact detector tail even if it took longer than the usual settling period.
    const through = Math.max(to, ...clips.filter((c) => c.inPrompt).map((c) => c.finalized));
    if (through > to) frames.push(...this.samples.filter((f) => f.seq > to && f.seq <= through));
    const data = { ...window, frames, clips };
    return { ...data, issues: findings(data) };
  }

  // Seal just the completed windows. Resuming starts a fresh preparation
  // interval, so its context cannot overlap a previously reviewed attempt.
  checkpoint() {
    if (this.segmentStart) this.segmentStart.discardReason = "unfinished";
    for (const [index, window] of this.windows.entries()) {
      this.review.push(this.attempt(window, index));
    }
    this.release();
  }

  finish() {
    this.checkpoint();
  }

  private release() {
    this.startSeq = Infinity;
    this.phaseFrames = 0;
    this.clipped = false;
    this.samples = [];
    this.windows = [];
    this.clips = [];
    this.requests.clear();
    this.current = undefined;
    this.segmentStart = undefined;
    this.tail = undefined;
    this.pending = undefined;
  }

  clear() {
    for (const f of this.samples) f.xyz?.fill(0);
    for (const attempt of this.review) for (const f of attempt.frames) f.xyz?.fill(0);
    this.review = [];
    this.release();
  }
}
