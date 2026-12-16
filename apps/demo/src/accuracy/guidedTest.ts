import type { CandidateLabel } from "../inference/candidateDecision";
import type { CandidateInferenceResult } from "../inference/candidateInferenceProtocol";
import type { ModelId } from "../modelBundle/comparisonModels";
import { distribution } from "../performance/measurements";
import type { TimingEvent, TimingSink } from "../performance/timing";
import type { DiagnosticCapture } from "./diagnosticCapture";

export type Gesture = Exclude<CandidateLabel, "other">;
export const gestures = ["hello", "no", "please", "thank_you", "yes"] as const;
export type Cue = Gesture | "idle" | "movement";
export const rounds = 10;
export const prepareMs = 2000;
export const actionMs = 4000;
export const finishMs = 1000;

export function planTest(random = Math.random): Cue[] {
  const plan: Cue[] = [];
  for (let round = 0; round < rounds; round++) {
    const signs = [...gestures];
    for (let i = signs.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [signs[i], signs[j]] = [signs[j]!, signs[i]!];
    }
    plan.push(...signs, round % 2 === 0 ? "idle" : "movement");
  }
  return plan;
}

export interface FirstPredictions {
  readonly index: number;
  readonly labels: Partial<Record<ModelId, Gesture>>;
}

// A session-local join key and the actual first/extra labels for each prompt.
// Keep these outside the public shape of the original aggregate download.
export interface CompletedPrompt {
  readonly number: number;
  readonly cue: Cue;
  readonly first: number;
  readonly last: number;
  readonly labels: ReadonlyMap<ModelId, readonly Gesture[]>;
}

interface Trial {
  index: number;
  cue: Cue;
  first: number;
  last: number;
  durationMs: number;
  labels: Map<ModelId, Gesture[]>;
  latencies: number[];
}

interface Detection {
  trial: Trial;
  finalized: number;
  predictions?: Map<ModelId, Gesture>;
}

export function summarize(
  modelId: ModelId,
  trials: readonly Pick<CompletedPrompt, "cue" | "labels">[],
) {
  const bySign = gestures.map((gesture) => {
    const attempts = trials.filter((t) => t.cue === gesture);
    let missed = 0;
    let extra = 0;
    const predictions = { hello: 0, no: 0, please: 0, thank_you: 0, yes: 0 };
    for (const trial of attempts) {
      const labels = trial.labels.get(modelId);
      if (labels?.[0]) {
        predictions[labels[0]]++;
        extra += labels.length - 1;
      } else missed++;
    }
    const correct = predictions[gesture];
    return {
      gesture,
      attempts: attempts.length,
      correct,
      wrong: attempts.length - missed - correct,
      missed,
      extra,
      predictions,
    };
  });
  const sum = (key: "correct" | "wrong" | "missed" | "extra") =>
    bySign.reduce((total, sign) => total + sign[key], 0);
  const activations = (cue: "idle" | "movement") =>
    trials
      .filter((t) => t.cue === cue)
      .reduce((total, trial) => total + (trial.labels.get(modelId)?.length ?? 0), 0);
  const idle = activations("idle");
  const movement = activations("movement");
  return {
    modelId,
    correct: sum("correct"),
    wrong: sum("wrong"),
    missed: sum("missed"),
    extra: sum("extra"),
    falseActivations: idle + movement,
    idle,
    movement,
    bySign,
  };
}

// Only the accuracy route uses this sink. The worker sees no prompts. Attribute a result by the
// first frame of its clip, never by whichever instruction happens to be visible when it arrives.
export class GuidedTest implements TimingSink {
  readonly draining = false;
  paused = false;
  resumeSeq = 0;
  private running = false;
  private lastSeq = -1;
  private trials: Trial[] = [];
  private current?: Trial;
  private opened = 0;
  private finalized?: Detection;
  private requests = new Map<number, Detection>();
  private previousPresented?: number;
  private processed = 0;
  private dropped = 0;
  private callbacks = 0;
  private missing = 0;
  private sourceKnown = true;
  private startSeq = 0;
  private started = 0;
  private elapsedMs = 0;
  private capture?: DiagnosticCapture;
  private onFirst?: (first: FirstPredictions) => void;

  // Resolve at the time a frame arrives. Opting in after camera setup must not restart workers.
  readonly observer = () => (this.paused ? undefined : this.capture);

  constructor(
    private readonly models: readonly ModelId[],
    private readonly now = () => performance.now(),
  ) {}

  begin(capture?: DiagnosticCapture, onFirst?: (first: FirstPredictions) => void) {
    this.running = true;
    this.onFirst = onFirst;
    this.startSeq = this.lastSeq + 1;
    this.started = this.now();
    this.capture = capture;
    capture?.begin(this.startSeq);
  }

  open(cue: Cue) {
    if (this.paused || !this.running) return;
    this.opened = this.now();
    this.capture?.open(cue, this.lastSeq + 1, this.trials.length + 1);
    this.current = {
      index: this.trials.length,
      cue,
      first: this.lastSeq + 1,
      last: Infinity,
      durationMs: 0,
      labels: new Map(),
      latencies: [],
    };
  }

  close() {
    if (!this.current) return;
    this.current.last = this.lastSeq;
    this.current.durationMs = Math.round(this.now() - this.opened);
    this.trials.push(this.current);
    this.capture?.close(this.current.last);
    this.current = undefined;
  }

  // Freeze a completed prompt after its settling interval. No waiting time or
  // camera frames from the review belong to either side of this boundary.
  pause() {
    if (!this.running || this.paused || this.current) return;
    this.elapsedMs += this.now() - this.started;
    this.paused = true;
    this.resumeSeq = this.lastSeq + 1;
    // Cancel callbacks still in flight. They cannot become pending work in
    // the next segment and were intentionally excluded from capture.
    this.callbacks = this.processed + this.dropped;
    this.finalized = undefined;
    this.requests.clear();
    this.previousPresented = undefined;
    this.capture?.checkpoint();
  }

  resume(capture?: DiagnosticCapture) {
    if (!this.running || !this.paused) return;
    this.startSeq = this.resumeSeq;
    if (!this.capture && capture) {
      this.capture = capture;
      capture.begin(this.startSeq);
    } else this.capture?.resume(this.startSeq);
    this.started = this.now();
    this.paused = false;
  }

  record(event: TimingEvent) {
    if (this.paused) return;
    if (event.kind === "callback") this.lastSeq = event.seq;
    if (!this.running || ("seq" in event && event.seq < this.startSeq)) return;
    this.capture?.record(event);
    switch (event.kind) {
      case "callback":
        this.callbacks++;
        if (event.presented === undefined) this.sourceKnown = false;
        else if (this.previousPresented !== undefined) {
          const skipped = event.presented - this.previousPresented - 1;
          if (skipped < 0) this.sourceKnown = false;
          else this.missing += skipped;
        }
        this.previousPresented = event.presented;
        break;
      case "detector":
        this.processed++;
        break;
      case "captureFailed":
      case "classificationDrop":
      case "rejected":
      case "replaced":
        this.dropped++;
        break;
      case "finalized": {
        const start = event.startSeq;
        this.finalized = undefined;
        if (start === undefined || start < this.startSeq) break;
        const trial =
          this.current && this.current.first <= start
            ? this.current
            : this.trials.find((t) => t.first <= start && start <= t.last);
        if (trial) this.finalized = { trial, finalized: this.now() };
        break;
      }
      case "request":
        if (this.finalized) this.requests.set(event.requestId, this.finalized);
        this.finalized = undefined;
        break;
      case "unpresented":
        this.requests.delete(event.requestId);
        break;
      case "present": {
        const detection = this.requests.get(event.requestId);
        this.requests.delete(event.requestId);
        if (!detection?.predictions) break;
        const { trial, predictions, finalized } = detection;
        trial.latencies.push(this.now() - finalized);
        let changed = false;
        for (const [id, label] of predictions) {
          const labels = trial.labels.get(id) ?? [];
          if (!labels.length) changed = true;
          labels.push(label);
          trial.labels.set(id, labels);
        }
        // Publish only when a model makes its first scored prediction. Late
        // results still count for their own prompt, never the next one.
        if (changed && this.onFirst && trial === (this.current ?? this.trials.at(-1))) {
          const labels: FirstPredictions["labels"] = {};
          for (const [model, guesses] of trial.labels) labels[model] = guesses[0]!;
          this.onFirst({ index: trial.index, labels });
        }
        break;
      }
    }
  }

  commit(result: CandidateInferenceResult) {
    const detection = this.requests.get(result.requestId);
    if (!detection) return;
    const predictions = new Map<ModelId, Gesture>();
    for (const id of this.models) {
      const decision =
        result.comparisons?.find((row) => row.modelId === id)?.decision ??
        (id === result.bundle.id ? result.decision : undefined);
      if (decision?.kind === "target") predictions.set(id, decision.label);
    }
    detection.predictions = predictions;
  }

  completedPrompts(): CompletedPrompt[] {
    return this.trials.map(({ index, cue, first, last, labels }) => ({
      number: index + 1,
      cue,
      first,
      last,
      labels,
    }));
  }

  finish() {
    this.running = false;
    this.current = undefined;
    this.requests.clear();
    this.onFirst = undefined;
    const durationMs = Math.round(this.elapsedMs + (this.paused ? 0 : this.now() - this.started));
    this.capture?.finish();
    this.capture = undefined;
    const controls = this.trials.filter((t) => t.cue === "idle" || t.cue === "movement");
    const controlMs = (cue: Cue) =>
      controls.filter((t) => t.cue === cue).reduce((total, t) => total + t.durationMs, 0);
    return {
      format: "signlab-guided-accuracy/1",
      complete: this.trials.length === rounds * (gestures.length + 1),
      attempts: this.trials.length - controls.length,
      controls: controls.length,
      idleMs: controlMs("idle"),
      movementMs: controlMs("movement"),
      durationMs,
      models: this.models.map((id) => summarize(id, this.trials)),
      frames: {
        processed: this.processed,
        processedFps: durationMs ? (this.processed * 1000) / durationMs : null,
        dropped: this.sourceKnown ? this.missing + this.dropped : null,
        pending: this.callbacks - this.processed - this.dropped,
      },
      finalizationToPresentationMs: distribution(this.trials.flatMap((t) => t.latencies)),
    };
  }
}

export type AccuracyReport = ReturnType<GuidedTest["finish"]>;
