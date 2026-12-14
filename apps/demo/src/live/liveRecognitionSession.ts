import overload from "../../resources/live-overload-v1.json";
import {
  createCandidateInferenceWorkerClient,
  type CandidateInferenceClientEvent,
  type CandidateInferenceWorkerClient,
} from "../inference/CandidateInferenceWorkerClient";
import {
  CandidateObservationProjector,
  createCandidateEventDetector,
  type CandidateEvent,
  type CandidateEventDetector,
  type CandidateEventState,
} from "../inference/candidateEvents";
import type {
  CandidateInferenceInput,
  CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import {
  createLandmarkWorkerClient,
  type LandmarkClientEvent,
  type LandmarkWorkerClient,
} from "../landmarks/LandmarkWorkerClient";
import type { LandmarkModelAssetBuffers } from "../landmarks/landmarkModelAssets";
import type { LandmarkFrameMessage } from "../landmarks/protocol";
import type { VerifiedModelBundle } from "../modelBundle/modelBundleSession";
import type { TimingSink } from "../performance/timing";

export type LiveRecognitionPhase =
  "loading" | "ready" | "watching" | "recording" | "classifying" | "result" | "failed";

export interface LiveRecognitionDiagnostics {
  readonly detectorState: CandidateEventState | "not_ready";
  readonly landmarkState: "waiting" | "usable" | "no_hands" | "invalid";
  readonly detectedHands: 0 | 1 | 2;
  readonly processedFrames: number;
  readonly droppedFrames: number;
  readonly backend: "wasm" | null;
  readonly bundle: { readonly id: string; readonly version: string } | null;
}

export interface LiveRecognitionSnapshot {
  readonly phase: LiveRecognitionPhase;
  readonly stableResult: CandidateInferenceResult | null;
  readonly failureCode: string | null;
  readonly diagnostics?: LiveRecognitionDiagnostics;
}

export type LiveLandmarkClient = Pick<LandmarkWorkerClient, "initialize" | "submitFrame" | "close">;
export type LiveInferenceClient = Pick<
  CandidateInferenceWorkerClient,
  "initialize" | "classify" | "close"
>;
export interface LiveRecognitionSessionOptions {
  readonly bundle: VerifiedModelBundle;
  readonly taskBuffers: LandmarkModelAssetBuffers;
  readonly onState: (snapshot: LiveRecognitionSnapshot) => void;
  readonly timing?: TimingSink;
  readonly nowMs?: () => number;
  readonly createLandmarkClient?: (
    onEvent: (event: LandmarkClientEvent) => void,
    timing?: TimingSink,
  ) => LiveLandmarkClient;
  readonly createInferenceClient?: (
    onEvent: (event: CandidateInferenceClientEvent) => void,
  ) => LiveInferenceClient;
}

type BufferedFrame = readonly [detectorIndex: number, frame: LandmarkFrameMessage];

interface Classification {
  readonly id: number;
  readonly startedMs: number;
  readonly sourceUs: number;
  readonly watchdog: ReturnType<typeof setTimeout>;
  expired: boolean;
}

const QUALITY_EVIDENCE = { timestampDiscontinuityCount: 0, gaps: [] } as const;
const INITIAL_SNAPSHOT = { phase: "loading", stableResult: null, failureCode: null } as const;

export class LiveRecognitionSession {
  private snapshotValue: LiveRecognitionSnapshot;
  private diagnosticsValue: LiveRecognitionDiagnostics;
  private readonly projector = new CandidateObservationProjector();
  private detector: CandidateEventDetector | null = null;
  private landmarkClient: LiveLandmarkClient | null = null;
  private inferenceClient: LiveInferenceClient | null = null;
  private readyWorkers = 0;
  private closed = false;
  private landmarkClosePromise: Promise<void> = Promise.resolve();
  private nextDetectorIndex = 0;
  private nextRequestId = 0;
  private active: Classification | null = null;
  private previousSourceUs = 0;
  private retryUntilUs = 0;
  private bufferedFrames: BufferedFrame[] = [];
  private retentionUs = 0;

  constructor(private readonly options: LiveRecognitionSessionOptions) {
    this.diagnosticsValue = Object.freeze({
      detectorState: "not_ready",
      landmarkState: "waiting",
      detectedHands: 0,
      processedFrames: 0,
      droppedFrames: 0,
      backend: null,
      bundle: null,
    });
    this.snapshotValue = Object.freeze({
      ...INITIAL_SNAPSHOT,
      diagnostics: this.diagnosticsValue,
    });
    options.onState(this.snapshotValue);
  }

  async initialize(): Promise<void> {
    try {
      this.detector = await createCandidateEventDetector(this.options.bundle);
      if (this.closed) return;
      this.updateDiagnostics({ detectorState: this.detector.state });
      const config = this.detector.config;
      this.retentionUs =
        config.maximum_event_duration_us +
        config.pre_roll_us +
        config.finalization_duration_us +
        config.maximum_gap_us;
      const landmarkFactory = this.options.createLandmarkClient ?? createLandmarkWorkerClient;
      const inferenceFactory =
        this.options.createInferenceClient ?? createCandidateInferenceWorkerClient;
      this.landmarkClient = landmarkFactory(
        (event) => this.handleLandmarkEvent(event),
        this.options.timing,
      );
      this.inferenceClient = inferenceFactory((event) => this.handleInferenceEvent(event));
      this.landmarkClient.initialize(
        this.options.taskBuffers.handModelBuffer,
        this.options.taskBuffers.poseModelBuffer,
      );
      if (this.closed || this.snapshotValue.phase === "failed") return;
      await this.inferenceClient.initialize(this.options.bundle);
    } catch {
      this.fail("live.recognition.initialization.failed");
    }
  }

  submitFrame(frame: ImageBitmap, captureTimestampMs: number, seq?: number): number | null {
    if (
      this.closed ||
      this.landmarkClient === null ||
      ["failed", "loading"].includes(this.snapshotValue.phase)
    ) {
      frame.close();
      if (seq !== undefined) {
        this.options.timing?.record({ kind: "rejected", seq });
      }
      return null;
    }
    if (["ready", "result"].includes(this.snapshotValue.phase)) this.publish("watching");
    try {
      return this.landmarkClient.submitFrame(frame, captureTimestampMs, seq);
    } catch {
      if (seq !== undefined) this.options.timing?.record({ kind: "rejected", seq });
      this.fail("live.recognition.frame_submission.failed");
      return null;
    }
  }

  close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.bufferedFrames = [];
      this.projector.reset();
      if (this.snapshotValue.phase !== "failed") this.closeClients();
    }
    return this.landmarkClosePromise;
  }

  private handleLandmarkEvent(event: LandmarkClientEvent): void {
    if (this.closed || this.snapshotValue.phase === "failed") {
      if (event.type === "frame") this.options.timing?.record({ kind: "late" });
      return;
    }
    switch (event.type) {
      case "ready":
        if (++this.readyWorkers === 2) this.publish("ready");
        return;
      case "frame-dropped":
        this.options.timing?.record({ kind: "replaced", seq: event.frameId });
        this.updateDiagnostics({ droppedFrames: event.droppedFrames });
        return;
      case "frame":
        this.options.timing?.record({
          kind: "landmark",
          seq: event.frameId,
          processingMs: event.processingMs,
          ...(event.stages && { stages: event.stages }),
        });
        // Segmentation never waits for a previous decision. The landmark client still
        // owns one active bitmap and one replaceable pending bitmap.
        this.handleLandmarkFrame(event);
        return;
      case "failure":
      case "worker-transport-failure":
        return this.fail(event.code);
      default:
        return this.fail("live.recognition.landmark_worker.stopped");
    }
  }

  private expired(request: Classification): boolean {
    // Never subtract a media timestamp from the main thread's performance clock.
    return (
      request.expired ||
      (this.options.nowMs?.() ?? performance.now()) - request.startedMs >
        overload.maximum_request_age_ms ||
      this.previousSourceUs - request.sourceUs > overload.maximum_request_age_ms * 1000
    );
  }

  private retry(): void {
    this.retryUntilUs = this.previousSourceUs + overload.recovery_interval_us;
    if (this.active) this.active.expired = true;
    this.publish("watching", null);
  }

  private handleLandmarkFrame(frame: LandmarkFrameMessage): void {
    const detector = this.detector!;
    try {
      const gap =
        this.nextDetectorIndex > 0 &&
        frame.relativeTimestampUs - this.previousSourceUs > detector.config.maximum_gap_us;
      this.previousSourceUs = frame.relativeTimestampUs;
      if (gap) {
        this.projector.reset();
        detector.interrupt();
        this.retryUntilUs = frame.relativeTimestampUs + overload.recovery_interval_us;
      }
      const detectorIndex = this.nextDetectorIndex++;
      this.bufferedFrames.push([detectorIndex, frame]);
      const cutoff = frame.relativeTimestampUs - this.retentionUs;
      while (
        this.bufferedFrames.length > overload.maximum_buffered_frames ||
        (this.bufferedFrames[0]?.[1].relativeTimestampUs ?? cutoff) < cutoff
      )
        this.bufferedFrames.shift();
      const observation = this.projector.project(frame);
      const event = detector.push(observation);
      this.options.timing?.record({
        kind: "detector",
        seq: frame.frameId,
        valid: frame.valid,
        // Match CandidateEventDetector.updateMotion. A completed frame may be unusable.
        usable:
          observation.handPresent &&
          observation.qualityOk &&
          observation.motionQ <= detector.config.maximum_motion_q,
      });
      const detectedHands = frame.hands.filter((hand) => hand.present).length as 0 | 1 | 2;
      this.updateDiagnostics({
        detectorState: detector.state,
        landmarkState: !frame.valid ? "invalid" : detectedHands === 0 ? "no_hands" : "usable",
        detectedHands,
        processedFrames: this.diagnosticsValue.processedFrames + 1,
      });
      if (event !== null) this.classify(event, frame.frameId);
      else if (this.active && this.expired(this.active)) this.retry();
      else
        this.publish(
          ["arming", "recording", "finalizing"].includes(detector.state)
            ? "recording"
            : this.active
              ? "classifying"
              : "watching",
        );
    } catch {
      this.fail("live.recognition.landmark_frame.invalid");
    }
  }

  private classify(event: CandidateEvent, seq: number): void {
    if (this.options.timing) {
      // Detector indices omit skipped source frames. Settling also ends after the last motion.
      const endSeq = this.bufferedFrames.find(([index]) => index === event.lastFrameIndex)?.[1]
        .frameId;
      if (endSeq !== undefined) this.options.timing.record({ kind: "finalized", seq, endSeq });
    }
    // Withdrawal can end a valid sign. Missing time, failed tracking and another
    // hand sample across a broken signal cannot safely stand in for withdrawal.
    const interrupted =
      event.terminationReason === "signal_gap" &&
      this.bufferedFrames.some(
        ([index, frame]) =>
          index > event.lastFrameIndex &&
          (!frame.valid || frame.hands.some((hand) => hand.present)),
      );
    if (this.active || interrupted) return this.retry();
    const input = this.buildInput(event);
    while ((this.bufferedFrames[0]?.[0] ?? event.lastFrameIndex + 1) <= event.lastFrameIndex)
      this.bufferedFrames.shift();
    if (input === null) return this.retry();
    const client = this.inferenceClient;
    if (client === null) return this.fail("live.recognition.inference.unavailable");
    const requestId = this.nextRequestId++;
    this.retryUntilUs = 0;
    this.active = {
      id: requestId,
      startedMs: this.options.nowMs?.() ?? performance.now(),
      sourceUs: this.previousSourceUs,
      expired: false,
      watchdog: setTimeout(() => {
        if (this.active?.id === requestId) this.fail("live.recognition.inference.stalled");
      }, overload.stalled_request_ms),
    };
    this.publish("classifying");
    try {
      if (import.meta.env.SIGNLAB_BENCHMARK === true)
        this.options.timing?.candidate?.(requestId, event.firstTimestampUs, event.lastTimestampUs);
      this.options.timing?.record({ kind: "request", requestId });
      client.classify(requestId, input);
    } catch {
      this.fail("live.recognition.classification.failed");
    }
  }

  private buildInput(event: CandidateEvent): CandidateInferenceInput | null {
    const expectedCount = event.lastFrameIndex - event.firstFrameIndex + 1;
    const frames = this.bufferedFrames.filter(
      ([index]) => index >= event.firstFrameIndex && index <= event.lastFrameIndex,
    );
    if (
      expectedCount <= 0 ||
      frames.length !== expectedCount ||
      frames[0]?.[1].relativeTimestampUs !== event.firstTimestampUs ||
      frames.at(-1)?.[1].relativeTimestampUs !== event.lastTimestampUs ||
      frames.some(
        ([detectorIndex, frame], index) =>
          detectorIndex !== event.firstFrameIndex + index ||
          !frame.valid ||
          (index > 0 && frame.relativeTimestampUs <= frames[index - 1]![1].relativeTimestampUs),
      )
    )
      return null;
    const firstTimestampUs = event.firstTimestampUs;
    return {
      frames: frames.map(([, frame]) => ({
        relativeTimestampUs: frame.relativeTimestampUs - firstTimestampUs,
        valid: frame.valid,
        hands: frame.hands,
        bodyAnchors: frame.bodyAnchors,
      })),
      sourceMirrorState: "not_mirrored",
      quality: QUALITY_EVIDENCE,
    };
  }

  private handleInferenceEvent(event: CandidateInferenceClientEvent): void {
    if (this.closed || this.snapshotValue.phase === "failed") {
      if (event.type === "result") this.options.timing?.record({ kind: "late" });
      return;
    }
    switch (event.type) {
      case "ready":
        this.updateDiagnostics({ backend: event.backend, bundle: event.bundle });
        if (++this.readyWorkers === 2) this.publish("ready");
        return;
      case "result": {
        const request = this.active;
        if (!request || event.requestId !== request.id) {
          this.options.timing?.record({ kind: "late" });
          return this.fail("live.recognition.inference.result_mismatch");
        }
        this.options.timing?.record({ kind: "reply", requestId: event.requestId });
        clearTimeout(request.watchdog);
        this.active = null;
        if (this.expired(request)) {
          this.options.timing?.record({ kind: "unpresented", requestId: event.requestId });
          return this.retry();
        }
        return this.publish("result", event);
      }
      case "failure":
      case "worker-transport-failure":
        return this.fail(event.code);
      default:
        return this.fail("live.recognition.inference_worker.stopped");
    }
  }

  private publish(
    phase: LiveRecognitionPhase,
    stableResult = this.snapshotValue.stableResult,
    failureCode: string | null = this.previousSourceUs < this.retryUntilUs
      ? "live.recognition.slow"
      : null,
  ): void {
    this.snapshotValue = Object.freeze({
      phase,
      stableResult,
      failureCode,
      diagnostics: this.diagnosticsValue,
    });
    this.options.onState(this.snapshotValue);
  }

  private updateDiagnostics(update: Partial<LiveRecognitionDiagnostics>): void {
    this.diagnosticsValue = Object.freeze({ ...this.diagnosticsValue, ...update });
  }

  private fail(code: string): void {
    if (this.closed || this.snapshotValue.phase === "failed") return;
    this.bufferedFrames = [];
    this.projector.reset();
    this.publish("failed", this.snapshotValue.stableResult, code);
    this.closeClients();
  }

  private closeClients(): void {
    if (this.active) clearTimeout(this.active.watchdog);
    this.active = null;
    this.inferenceClient?.close();
    this.landmarkClosePromise = this.landmarkClient?.close() ?? Promise.resolve();
  }
}
