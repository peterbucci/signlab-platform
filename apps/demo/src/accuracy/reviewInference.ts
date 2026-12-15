import overload from "../../resources/live-overload-v1.json";
import {
  createCandidateInferenceWorkerClient,
  type CandidateInferenceClientEvent,
} from "../inference/CandidateInferenceWorkerClient";
import type {
  CandidateInferenceInput,
  CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import { liveDesktopPlan, type ReplayFrame } from "../inference/desktopPreprocessing";
import { replayPredictions, type ReplayPrediction } from "../inference/replayInference";
import type { LiveInferenceClient } from "../live/liveRecognitionSession";
import type { InferenceBundle } from "../modelBundle/comparisonModels";

type Listener = (event: CandidateInferenceClientEvent) => void;

// The guided test already verified and loaded the original models. Keep that one
// worker for local rescoring without a new model fetch or a second set of engines.
class SharedClient implements LiveInferenceClient {
  private readonly worker = createCandidateInferenceWorkerClient((event) => this.receive(event));
  private live?: Listener;
  private ready = false;
  private closed = false;
  private retained = false;
  private classifying = false;
  private queued?: { id: number; input: CandidateInferenceInput };
  private review?: (reply?: CandidateInferenceResult) => void;
  private watchdog?: ReturnType<typeof setTimeout>;
  // Live requests count up from zero. Keep review IDs separate from live timing and test probes.
  private reviewId = Number.MAX_SAFE_INTEGER - 1;

  constructor(listener: Listener) {
    this.live = listener;
  }

  initialize(bundle: InferenceBundle) {
    return this.worker.initialize(bundle);
  }

  classify(id: number, input: CandidateInferenceInput) {
    if (!this.live || this.queued) throw new Error("review.live.unavailable");
    // Continue can race a cancelled replay. The live session allows just one
    // classification in flight and keeps its original deadline while we drain.
    if (this.review) {
      this.queued = { id, input };
      return;
    }
    this.classifying = true;
    this.worker.classify(id, input);
  }

  private receive(event: CandidateInferenceClientEvent) {
    if (this.closed) return;
    if (event.type === "ready") {
      this.ready = true;
    } else if (event.type === "result" || (event.type === "failure" && !event.fatal)) {
      clearTimeout(this.watchdog);
      // The underlying client validates the request ID before dispatching.
      if (this.review) {
        this.review(event.type === "result" ? event : undefined);
        this.review = undefined;
        const queued = this.queued;
        this.queued = undefined;
        if (queued) this.classify(queued.id, queued.input);
        return;
      }
      this.classifying = false;
    } else {
      const listener = this.live;
      this.dispose();
      listener?.(event);
      return;
    }
    this.live?.(event);
  }

  private watch() {
    this.watchdog = setTimeout(
      () =>
        this.receive({
          type: "worker-transport-failure",
          code: "candidate.inference.transport.failed",
        }),
      overload.stalled_request_ms,
    );
  }

  predict(frames: readonly ReplayFrame[], signal: AbortSignal) {
    return new Promise<readonly ReplayPrediction[]>((resolve, reject) => {
      signal.throwIfAborted();
      if (!this.ready || this.closed || this.classifying || this.review)
        throw new Error("review.worker.unavailable");
      const abort = () => reject(new DOMException("Review cancelled", "AbortError"));
      signal.addEventListener("abort", abort, { once: true });
      // An abort stops the caller immediately. Still consume the worker's reply
      // here so it can never enter live predictions, scoring or diagnostics.
      this.review = (reply) => {
        signal.removeEventListener("abort", abort);
        if (signal.aborted) return;
        if (!reply) return reject(new Error("review.worker.failed"));
        try {
          resolve(replayPredictions(reply));
        } catch (error) {
          reject(error instanceof Error ? error : new Error("review.worker.failed"));
        }
      };
      this.watch();
      this.worker.replay(this.reviewId--, frames, liveDesktopPlan);
    });
  }

  retain() {
    if (this.live && this.ready) this.retained = true;
  }

  close() {
    if (!this.live) return;
    this.live = undefined;
    this.queued = undefined;
    if (!this.retained) this.dispose();
    // The camera session no longer owns a watchdog for its last request.
    else if (this.classifying) this.watch();
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.live = undefined;
    this.queued = undefined;
    clearTimeout(this.watchdog);
    this.review?.();
    this.review = undefined;
    this.worker.close();
  }
}

/** Accuracy route ownership spans pauses and, with opt-in, the final review. */
export class ReviewInference {
  private client?: SharedClient;

  readonly createInferenceClient = (listener: Listener): LiveInferenceClient => {
    this.dispose();
    this.client = new SharedClient(listener);
    return this.client;
  };

  predict(frames: readonly ReplayFrame[], signal: AbortSignal) {
    if (!this.client) return Promise.reject(new Error("review.worker.unavailable"));
    return this.client.predict(frames, signal);
  }

  retain() {
    this.client?.retain();
  }

  dispose() {
    this.client?.dispose();
    this.client = undefined;
  }
}
