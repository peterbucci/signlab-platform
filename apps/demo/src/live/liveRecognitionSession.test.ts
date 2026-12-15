import { describe, expect, it, vi } from "vitest";

import fixture from "../../fixtures/candidate-runtime-goldens-v1.json";
import config from "../../resources/candidate-event-detector-v1.json";
import plan from "../../resources/hand-local-64-1.default.json";
import overload from "../../resources/live-overload-v1.json";
import type { CandidateInferenceClientEvent } from "../inference/CandidateInferenceWorkerClient";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceInput,
  type CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import { preprocessCandidate } from "../inference/candidatePreprocessing";
import type { DesktopTrace } from "../inference/desktopEvents";
import type { LandmarkClientEvent } from "../landmarks/LandmarkWorkerClient";
import {
  LANDMARK_WORKER_PROTOCOL_VERSION,
  absentBodyAnchors,
  absentHandSlots,
  type HandSlot,
  type LandmarkFrameMessage,
  type LandmarkPoint,
} from "../landmarks/protocol";
import type { VerifiedModelBundle } from "../modelBundle/modelBundleSession";
import type { TimingEvent, TimingSink } from "../performance/timing";
import {
  LiveRecognitionSession,
  type DesktopObserver,
  type LiveInferenceClient,
  type LiveLandmarkClient,
  type LiveRecognitionSnapshot,
} from "./liveRecognitionSession";

const SEGMENTER_SHA256 = "sha256:0443badf68d34347a00096682cf049b6f49b5253c12e47bf61b068a597aa162d";
const QUALITY_SHA256 = "sha256:680b0904e1cc5d8e03119032e92920a3a0185917a600c4293323b7925da9a545";

const bundle = {
  id: "test-bundle",
  version: "1",
  manifest: {
    components: {
      segmenter_sha256: SEGMENTER_SHA256,
      quality_policy_sha256: QUALITY_SHA256,
    },
  },
  bytesByRole: { segmenter: new Blob([JSON.stringify(config)]) },
} as unknown as VerifiedModelBundle;

const point = (x: number): LandmarkPoint => ({
  x,
  y: 0,
  z: 0,
  visibility: null,
  presence: null,
});

function hand(x: number): HandSlot {
  const landmarks = Array.from({ length: 21 }, () => point(x));
  return {
    slotId: "hand_0",
    present: true,
    detectorIndex: 0,
    trackingId: "hand_0",
    handedness: "left",
    handednessConfidence: 0.9,
    imageLandmarks: landmarks,
    worldLandmarks: landmarks,
  };
}

function frame(
  frameId: number,
  timestampUs: number,
  x: number | null,
  valid = true,
): LandmarkFrameMessage {
  const hands = absentHandSlots();
  const base = {
    type: "frame" as const,
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    frameId,
    relativeTimestampUs: timestampUs,
    taskTimestampMs: Math.floor(timestampUs / 1_000),
    hands: x === null ? hands : ([hand(x), hands[1]] as const),
    bodyAnchors: absentBodyAnchors(),
    processingMs: 1,
    failureCount: 0,
  };
  return valid
    ? { ...base, valid: true, invalidReason: null, failureCode: null }
    : {
        ...base,
        valid: false,
        invalidReason: "task_inference_failed",
        failureCode: "extraction.runtime.inference.failed",
      };
}

const result = (requestId: number): CandidateInferenceResult => ({
  type: "result",
  protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  requestId,
  bundle: { id: bundle.id, version: bundle.version },
  backend: "wasm",
  decision: { kind: "target", label: "hello", confidence: 0.9 },
  reason: "accepted_target",
  rankedScores: [{ label: "hello", confidence: 0.9 }],
  timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 1, totalMs: 4 },
});

function harness(timing?: TimingSink, desktop = false, observer?: DesktopObserver) {
  let emitLandmark: (event: LandmarkClientEvent) => void = () => undefined;
  let emitInference: (event: CandidateInferenceClientEvent) => void = () => undefined;
  let frameId = 0;
  const snapshots: LiveRecognitionSnapshot[] = [];
  const classifyCalls: Array<{ requestId: number; input: CandidateInferenceInput }> = [];
  const landmark: LiveLandmarkClient = {
    initialize: vi.fn(() =>
      emitLandmark({
        type: "ready",
        protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
        startupMs: 1,
        failureCount: 0,
      }),
    ),
    submitFrame: vi.fn(() => frameId++),
    close: vi.fn(() => Promise.resolve()),
  };
  const inference: LiveInferenceClient = {
    initialize: vi.fn(() => {
      emitInference({
        type: "ready",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        bundle: { id: bundle.id, version: bundle.version },
        backend: "wasm",
        startupMs: 1,
      });
      return Promise.resolve();
    }),
    classify: vi.fn((requestId: number, input: CandidateInferenceInput) =>
      classifyCalls.push({ requestId, input }),
    ),
    close: vi.fn(),
  };
  const session = new LiveRecognitionSession({
    bundle: desktop
      ? {
          id: "desktop-dense",
          version: "1",
          selection: { primary: "desktop-dense", compare: false },
        }
      : bundle,
    timing,
    observer,
    taskBuffers: {
      handModelBuffer: new ArrayBuffer(1),
      poseModelBuffer: new ArrayBuffer(desktop ? 0 : 1),
    },
    onState: (snapshot) => snapshots.push(snapshot),
    createLandmarkClient: (onEvent) => {
      emitLandmark = onEvent;
      return landmark;
    },
    createInferenceClient: (onEvent) => {
      emitInference = onEvent;
      return inference;
    },
  });
  return {
    session,
    snapshots,
    classifyCalls,
    landmark,
    inference,
    emitLandmark: (event: LandmarkClientEvent) => emitLandmark(event),
    emitInference: (event: CandidateInferenceClientEvent) => emitInference(event),
  };
}

function emitActiveEvent(emit: (event: LandmarkClientEvent) => void, invalidInside = false): void {
  [0, 50_000, 100_000, 150_000, 200_000].forEach((timestampUs, index) =>
    emit(frame(index, timestampUs, index * 0.05)),
  );
  if (invalidInside) {
    emit(frame(5, 225_000, null, false));
    emit(frame(6, 250_000, 0.25));
    [275_000, 300_000, 325_000].forEach((timestampUs, offset) =>
      emit(frame(offset + 7, timestampUs, null)),
    );
  } else {
    [225_000, 250_000, 275_000].forEach((timestampUs, offset) =>
      emit(frame(offset + 5, timestampUs, null)),
    );
  }
}

function emitNextSign(
  emit: (event: LandmarkClientEvent) => void,
  firstId: number,
  startUs: number,
) {
  emitActiveEvent((sample) => {
    if (sample.type === "frame") {
      const relativeTimestampUs = startUs + sample.relativeTimestampUs;
      emit({
        ...sample,
        frameId: firstId + sample.frameId,
        relativeTimestampUs,
        taskTimestampMs: Math.floor(relativeTimestampUs / 1_000),
      });
    }
  });
}

describe("LiveRecognitionSession", () => {
  it.each([0, 60_000_000])(
    "starts a fresh motion baseline after a %i us review without resetting workers",
    async (reviewUs) => {
      const timing = { record: vi.fn(), draining: false, paused: false, resumeSeq: 0 };
      const traces: DesktopTrace[] = [];
      const runtime = harness(timing, true, {
        frame: (_, trace) => traces.push(trace),
        result: vi.fn(),
      });
      await runtime.session.initialize();
      for (let i = 0; i < 7; i++) runtime.emitLandmark(frame(i, i * 33_333, i * 0.02));
      expect(traces.at(-1)?.state).toBe("recording");
      timing.paused = true;
      timing.resumeSeq = 9;
      const close = vi.fn();
      runtime.session.submitFrame({ close } as unknown as ImageBitmap, 233, 7);
      expect(close).toHaveBeenCalledOnce();
      expect(runtime.landmark.submitFrame).not.toHaveBeenCalled();
      runtime.emitLandmark(frame(7, 233_331, 0.1));
      timing.paused = false;
      runtime.emitLandmark(frame(8, 266_664, 0.1));
      runtime.emitLandmark(frame(9, 299_997 + reviewUs, 0.5));
      expect(traces).toHaveLength(8);
      expect(traces.at(-1)).toMatchObject({ state: "inactive", motion: null, retained: false });
      expect(traces.at(-1)?.reason).toBeUndefined();
      expect(runtime.snapshots.at(-1)?.failureCode).toBeNull();
      for (let i = 1; i <= 12; i++)
        runtime.emitLandmark(
          frame(9 + i, (9 + i) * 33_333 + reviewUs, 0.5 + Math.min(i, 6) * 0.02),
        );
      expect(runtime.classifyCalls).toHaveLength(1);
      expect(timing.record).toHaveBeenCalledWith({
        kind: "finalized",
        startSeq: 12,
        seq: 21,
        endSeq: 21,
      });
      expect(runtime.landmark.initialize).toHaveBeenCalledOnce();
      expect(runtime.inference.initialize).toHaveBeenCalledOnce();
      await runtime.session.close();
    },
  );

  it.each([true, false])(
    "drops a classifier reply from before review (paused %s) and accepts the next one",
    async (paused) => {
      const timing = { record: vi.fn(), draining: false, paused: false, resumeSeq: 0 };
      const observer = { frame: vi.fn(), result: vi.fn() };
      const runtime = harness(timing, true, observer);
      await runtime.session.initialize();
      const send = (i: number, offset: number) =>
        runtime.emitLandmark(
          frame(i + offset, i * 33_333 + offset * 1_000_000, Math.min(i, 6) * 0.02),
        );
      for (let i = 0; i <= 12; i++) send(i, 0);
      timing.paused = paused;
      timing.resumeSeq = 13;
      if (!paused) send(0, 13);
      const count = runtime.snapshots.length;
      runtime.emitInference(result(0));
      expect(runtime.snapshots).toHaveLength(count);
      expect(observer.result).not.toHaveBeenCalled();
      timing.paused = false;
      if (paused) send(0, 13);
      for (let i = 1; i <= 12; i++) send(i, 13);
      runtime.emitInference(result(1));
      expect(runtime.snapshots.at(-1)?.stableResult).toEqual(result(1));
      expect(observer.result).toHaveBeenCalledOnce();
      await runtime.session.close();
    },
  );

  it("preserves both close signs and separates classifier replies from visible results", async () => {
    const frames: number[] = [];
    const traces: DesktopTrace[] = [];
    const replies: CandidateInferenceResult[] = [];
    const observer: DesktopObserver = {
      frame(sample, trace) {
        frames.push(sample.frameId);
        traces.push(trace);
      },
      result: (reply) => replies.push(reply),
    };
    async function run(review?: DesktopObserver) {
      const events: TimingEvent[] = [];
      const runtime = harness({ record: (e) => events.push(e), draining: false }, true, review);
      await runtime.session.initialize();
      const send = (i: number, x: number) => runtime.emitLandmark(frame(i, i * 33_333, x));
      for (let i = 0; i <= 12; i++) send(i, Math.min(i, 6) * 0.02);
      runtime.emitInference(result(0));
      // Five skipped cooldown frames. The next sign starts moving immediately.
      for (let i = 13; i <= 17; i++) send(i, 0);
      for (let i = 18; i <= 29; i++) send(i, Math.min(i - 17, 6) * 0.02);
      // Delay the second reply beyond the live deadline.
      for (let i = 30; i <= 43; i++) send(i, 0.12);
      runtime.emitInference(result(1));
      await runtime.session.close();
      send(44, 0);
      runtime.emitInference(result(1));
      return { events, snapshots: runtime.snapshots, inputs: runtime.classifyCalls };
    }
    const baseline = await run();
    const reviewed = await run(observer);
    expect(reviewed).toEqual(baseline);
    expect(frames).toEqual(Array.from({ length: 44 }, (_, i) => i));
    expect(traces.flatMap((trace, i) => (trace.finalized ? [i] : []))).toEqual([12, 29]);
    expect(reviewed.events).toContainEqual({
      kind: "finalized",
      startSeq: 20,
      seq: 29,
      endSeq: 29,
    });
    expect(replies).toEqual([result(0), result(1)]);
    expect(reviewed.events).toContainEqual({ kind: "unpresented", requestId: 1 });
    expect(reviewed.snapshots.at(-1)?.stableResult).toBeNull();
    expect(JSON.stringify([reviewed.events, reviewed.snapshots])).not.toContain("imageLandmarks");
  });

  it("reports a source gap only above 100 ms and distinguishes an extraction failure", async () => {
    const traces: DesktopTrace[] = [];
    const runtime = harness(undefined, true, {
      frame: (_, trace) => traces.push(trace),
      result: vi.fn(),
    });
    await runtime.session.initialize();
    for (let i = 0; i <= 3; i++) runtime.emitLandmark(frame(i, i * 33_333, i * 0.02));
    runtime.emitLandmark(frame(4, 199_999, 0.08));
    runtime.emitLandmark(frame(5, 300_000, 0.1));
    runtime.emitLandmark(frame(6, 333_333, null, false));
    expect(traces).toHaveLength(7);
    expect(traces[4]).toMatchObject({ state: "recording", retained: true });
    expect(traces[5]).toMatchObject({
      state: "inactive",
      retained: false,
      reason: "gap",
      motion: null,
    });
    expect(traces[6]).toMatchObject({ state: "inactive", reason: "invalid", motion: null });
    expect(runtime.classifyCalls).toHaveLength(0);
    await runtime.session.close();
  });

  it("sends the desktop classifier only the third moving frame onward, including the quiet tail", async () => {
    const trace: TimingEvent[] = [];
    const runtime = harness({ record: (event) => trace.push(event), draining: false }, true);
    await runtime.session.initialize();
    expect(runtime.landmark.initialize).toHaveBeenCalledWith(
      expect.any(ArrayBuffer),
      new ArrayBuffer(0),
      true,
    );
    // A 300 ms sweep at 20 FPS produces exactly ten observed rows.
    for (let i = 0; i < 22; i++)
      runtime.emitLandmark(frame(i, i * 50_000, Math.max(0, Math.min(i - 10, 6)) * 0.025));
    expect(runtime.classifyCalls).toHaveLength(0);
    runtime.emitLandmark(frame(22, 1_100_000, 6 * 0.025));
    expect(runtime.classifyCalls).toHaveLength(1);
    const { frames, quality } = runtime.classifyCalls[0]!.input;
    expect(frames.map((f) => f.relativeTimestampUs)).toEqual(
      Array.from({ length: 10 }, (_, i) => i * 50_000),
    );
    expect(frames.map((f) => f.hands[0].imageLandmarks?.[0]?.x)).toEqual(
      [3, 4, 5, 6, 6, 6, 6, 6, 6, 6].map((v) => v * 0.025),
    );
    expect(quality).toEqual({ timestampDiscontinuityCount: 0, gaps: [] });
    expect(trace).toContainEqual({ kind: "finalized", startSeq: 13, seq: 22, endSeq: 22 });
    runtime.emitInference(result(0));
    expect(runtime.snapshots.at(-1)?.stableResult?.decision).toEqual(result(0).decision);
    await runtime.session.close();
  });

  it.each(["camera gap", "failed extraction", "missing hand"])(
    "handles desktop %s while a clip is open",
    async (interruption) => {
      const runtime = harness(undefined, true);
      await runtime.session.initialize();
      for (let i = 0; i <= 12; i++) runtime.emitLandmark(frame(i, i * 33_333, i * 0.02));
      const gap = interruption === "camera gap" ? 100_000 : 0;
      for (let i = 13; i <= 18; i++)
        runtime.emitLandmark(
          frame(i, i * 33_333 + gap, null, i !== 13 || interruption !== "failed extraction"),
        );
      if (interruption === "missing hand") {
        expect(runtime.classifyCalls).toHaveLength(1);
        expect(runtime.classifyCalls[0]!.input.frames).toHaveLength(10);
      } else expect(runtime.classifyCalls).toHaveLength(0);
      await runtime.session.close();
    },
  );

  it("correlates source sequence gaps, finalization and inference without recording content", async () => {
    const trace: TimingEvent[] = [];
    const runtime = harness({ record: (event) => trace.push(event), draining: false });
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    runtime.session.submitFrame(bitmap, 5, 3);
    await runtime.session.initialize();
    const input = { close: vi.fn() } as unknown as ImageBitmap;
    runtime.session.submitFrame(input, 10, 6);
    expect(runtime.landmark.submitFrame).toHaveBeenCalledWith(input, 10, 6);
    runtime.emitLandmark({ type: "frame-dropped", frameId: 6, droppedFrames: 1 });
    emitActiveEvent((event) => {
      if (event.type === "frame")
        runtime.emitLandmark({ ...event, frameId: 7 + event.frameId * 2 });
    });

    // One frame was already in the landmark worker and one is new during classification.
    runtime.emitLandmark(frame(22, 300_000, null));
    runtime.session.submitFrame({ close: vi.fn() } as unknown as ImageBitmap, 350, 23);
    runtime.emitInference(result(0));
    await runtime.session.close();
    runtime.emitInference(result(0));
    runtime.emitLandmark(frame(24, 400_000, null));
    runtime.emitLandmark({
      type: "stopped",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      failureCount: 0,
    });

    expect(trace.filter(({ kind }) => kind !== "landmark" && kind !== "detector")).toEqual([
      { kind: "rejected", seq: 3 },
      { kind: "replaced", seq: 6 },
      { kind: "finalized", seq: 21, endSeq: 15 },
      { kind: "request", requestId: 0 },
      { kind: "reply", requestId: 0 },
      { kind: "late" },
      { kind: "late" },
    ]);
    expect(trace.filter(({ kind }) => kind === "landmark")).toEqual(
      [7, 9, 11, 13, 15, 17, 19, 21, 22].map((seq) => ({ kind: "landmark", seq, processingMs: 1 })),
    );
    expect(trace.filter(({ kind }) => kind === "detector")).toHaveLength(9);
    expect(runtime.landmark.submitFrame).toHaveBeenLastCalledWith(expect.anything(), 350, 23);
  });

  it("counts missing hands, excessive motion and invalid readings as processed but unusable", async () => {
    const trace: TimingEvent[] = [];
    const runtime = harness({ record: (event) => trace.push(event), draining: false });
    await runtime.session.initialize();
    runtime.emitLandmark(frame(1, 0, null));
    runtime.emitLandmark(frame(2, 50_000, 0));
    runtime.emitLandmark(frame(3, 100_000, 0.95));
    runtime.emitLandmark(frame(4, 150_000, null, false));
    expect(trace.filter(({ kind }) => kind === "detector")).toEqual([
      { kind: "detector", seq: 1, valid: true, usable: false },
      { kind: "detector", seq: 2, valid: true, usable: true },
      { kind: "detector", seq: 3, valid: true, usable: false },
      { kind: "detector", seq: 4, valid: false, usable: false },
    ]);
  });

  it("publishes current-session diagnostics from existing worker events", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    expect(runtime.snapshots.at(-1)?.diagnostics).toEqual({
      detectorState: "inactive",
      landmarkState: "waiting",
      detectedHands: 0,
      processedFrames: 0,
      droppedFrames: 0,
      backend: "wasm",
      bundle: { id: bundle.id, version: bundle.version },
    });

    const snapshotCount = runtime.snapshots.length;
    runtime.emitLandmark({ type: "frame-dropped", frameId: 0, droppedFrames: 2 });
    expect(runtime.snapshots).toHaveLength(snapshotCount);
    runtime.emitLandmark(frame(0, 0, 0.4));
    expect(runtime.snapshots.at(-1)?.diagnostics).toMatchObject({
      detectorState: "inactive",
      landmarkState: "usable",
      detectedHands: 1,
      processedFrames: 1,
      droppedFrames: 2,
    });

    runtime.emitLandmark(frame(1, 50_000, null));
    expect(runtime.snapshots.at(-1)?.diagnostics).toMatchObject({
      landmarkState: "no_hands",
      detectedHands: 0,
      processedFrames: 2,
      droppedFrames: 2,
    });
  });

  it("classifies one exact event with rebased frames and publishes its result", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    expect(runtime.snapshots.at(-1)?.phase).toBe("ready");

    emitActiveEvent(runtime.emitLandmark);

    expect(runtime.classifyCalls).toHaveLength(1);
    const request = runtime.classifyCalls[0]!;
    expect(request.input.frames.map((candidate) => candidate.relativeTimestampUs)).toEqual([
      0, 50_000, 100_000, 150_000, 200_000,
    ]);
    expect(request.input).toMatchObject({
      sourceMirrorState: "not_mirrored",
      quality: { timestampDiscontinuityCount: 0, gaps: [] },
    });
    expect(runtime.snapshots.at(-1)?.phase).toBe("classifying");

    const stable = result(request.requestId);
    runtime.emitInference(stable);
    expect(runtime.snapshots.at(-1)).toMatchObject({ phase: "result", stableResult: stable });
    expect(runtime.snapshots.at(-1)).not.toHaveProperty("feedbackContext");
    expect(JSON.stringify(runtime.snapshots)).not.toContain("bodyAnchors");
  });

  it("reconstructs the same tensor after a brief hand dropout inside a live event", async () => {
    const source = fixture.preprocessingCases[0]!.frames[0]!.hands[1] as unknown as HandSlot;
    async function capture(dropout: boolean) {
      const runtime = harness();
      await runtime.session.initialize();
      for (let i = 0; i < 20; i++) {
        const sample = frame(i, 500_000 + i * 50_000, null);
        const moving: HandSlot = {
          ...source,
          slotId: "hand_0",
          trackingId: "hand_0",
          imageLandmarks: source.imageLandmarks!.map((p) => ({
            ...p,
            x: p.x - Math.min(i, 7) * 0.02,
          })),
        };
        runtime.emitLandmark(
          dropout && i === 4 ? sample : { ...sample, hands: [moving, sample.hands[1]] },
        );
      }
      await runtime.session.close();
      expect(runtime.classifyCalls).toHaveLength(1);
      const { frames, sourceMirrorState, quality } = runtime.classifyCalls[0]!.input;
      return { quality, tensor: preprocessCandidate(frames, sourceMirrorState, quality, plan) };
    }

    const baseline = await capture(false);
    const recovered = await capture(true);
    expect(recovered.quality.gaps).toEqual([
      {
        signal: "hand_0",
        decision: "interpolate_linear",
        leftObservedFrameIndex: 3,
        leftObservedTimestampUs: 150_000,
        rightObservedFrameIndex: 5,
        rightObservedTimestampUs: 250_000,
      },
    ]);
    expect(recovered.tensor.validMask.some(Boolean)).toBe(true);
    expect(recovered.tensor.validMask).toEqual(baseline.tensor.validMask);
    expect(recovered.tensor.values).toEqual(baseline.tensor.values);
  });

  it("passes incoming frames to tracking while classifying and counts only actual queue loss", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    emitActiveEvent(runtime.emitLandmark);
    const close = vi.fn();
    const image = { close } as unknown as ImageBitmap;
    expect(runtime.session.submitFrame(image, 325)).toBe(0);
    expect(close).not.toHaveBeenCalled();
    runtime.emitLandmark(frame(18, 325_000, null));
    expect(runtime.snapshots.at(-1)?.diagnostics?.processedFrames).toBe(9);
    runtime.emitLandmark({ type: "frame-dropped", frameId: 19, droppedFrames: 2 });
    runtime.emitInference(result(runtime.classifyCalls[0]!.requestId));
    expect(runtime.snapshots.at(-1)?.diagnostics?.droppedFrames).toBe(2);
  });

  it("discards an event containing an invalid frame without classifying", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    emitActiveEvent(runtime.emitLandmark, true);
    expect(runtime.classifyCalls).toHaveLength(0);
    expect(runtime.snapshots.at(-1)).toMatchObject({
      phase: "watching",
      stableResult: null,
      failureCode: "live.recognition.slow",
    });
  });

  it("keeps only the configured timestamp window", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    for (let index = 0; index <= 10; index += 1) {
      runtime.emitLandmark(frame(index, index * 1_000_000, null));
    }
    expect(Reflect.get(runtime.session, "bufferedFrames")).toHaveLength(5);
    for (let i = 1; i <= 600; i++) runtime.emitLandmark(frame(i + 10, 10_000_000 + i, null));
    expect(Reflect.get(runtime.session, "bufferedFrames")).toHaveLength(
      overload.maximum_buffered_frames,
    );
  });

  it("distinguishes a tracking failure from the hand leaving the frame", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    for (let i = 0; i <= 4; i++) runtime.emitLandmark(frame(i, i * 50_000, i * 0.05));
    runtime.emitLandmark(frame(5, 225_000, null, false));
    runtime.emitLandmark(frame(6, 250_000, null, false));
    runtime.emitLandmark(frame(7, 275_000, null));
    expect(runtime.classifyCalls).toHaveLength(0);
    expect(runtime.snapshots.at(-1)?.failureCode).toBe("live.recognition.slow");
  });

  it("refuses to classify an interrupted sign, then recovers on a complete sign", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    for (let i = 0; i < 5; i++) runtime.emitLandmark(frame(i, i * 50_000, i * 0.05));
    runtime.emitLandmark(frame(5, 301_000, 0.38));
    expect(runtime.classifyCalls).toHaveLength(0);
    expect(runtime.snapshots.at(-1)?.failureCode).toBe("live.recognition.slow");
    for (let i = 1; i <= 20; i++) runtime.emitLandmark(frame(i + 5, 301_000 + 50_000 * i, null));
    expect(runtime.snapshots.at(-1)?.failureCode).toBeNull();
    emitNextSign(runtime.emitLandmark, 26, 1_351_000);
    expect(runtime.classifyCalls).toHaveLength(1);
    runtime.emitInference(result(0));
    expect(runtime.snapshots.at(-1)?.stableResult?.requestId).toBe(0);
  });

  it.each(["media", "wall"])(
    "withholds expired replies by %s time and never invents a presentation",
    async (clock) => {
      const trace: TimingEvent[] = [];
      const runtime = harness({ record: (event) => trace.push(event), draining: false });
      await runtime.session.initialize();
      const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
      emitActiveEvent(runtime.emitLandmark);
      if (clock === "wall") now.mockReturnValue(1_451);
      else
        for (let i = 1; i <= 10; i++)
          runtime.emitLandmark(frame(7 + i, 275_000 + i * 50_000, null));
      runtime.emitInference(result(0));
      expect(runtime.snapshots.at(-1)).toMatchObject({
        phase: "watching",
        stableResult: null,
        failureCode: "live.recognition.slow",
      });
      expect(trace.slice(-2)).toEqual([
        { kind: "reply", requestId: 0 },
        { kind: "unpresented", requestId: 0 },
      ]);
    },
  );

  it("does not queue more decisions if a second sign finishes while inference is stalled", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    emitActiveEvent(runtime.emitLandmark);
    for (let i = 1; i <= 5; i++) runtime.emitLandmark(frame(7 + i, 275_000 + i * 50_000, null));
    emitNextSign(runtime.emitLandmark, 13, 575_000);
    expect(runtime.classifyCalls).toHaveLength(1);
    runtime.emitInference(result(0));
    expect(runtime.snapshots.at(-1)?.failureCode).toBe("live.recognition.slow");
    expect(runtime.snapshots.at(-1)?.stableResult).toBeNull();
    for (let i = 1; i <= 5; i++) runtime.emitLandmark(frame(20 + i, 850_000 + i * 50_000, null));
    emitNextSign(runtime.emitLandmark, 26, 1_150_000);
    expect(runtime.classifyCalls).toHaveLength(2);
    runtime.emitInference(result(1));
    expect(runtime.snapshots.at(-1)?.stableResult?.requestId).toBe(1);
    expect(runtime.snapshots.at(-1)?.failureCode).toBeNull();
  });

  it("closes both workers after an unresponsive classifier and ignores a stale reply", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    vi.useFakeTimers();
    try {
      emitActiveEvent(runtime.emitLandmark);
      vi.advanceTimersByTime(overload.stalled_request_ms);
      runtime.emitInference(result(0));
      expect(runtime.snapshots.at(-1)).toMatchObject({
        phase: "failed",
        stableResult: null,
        failureCode: "live.recognition.inference.stalled",
      });
      expect(runtime.landmark.close).toHaveBeenCalledOnce();
      expect(runtime.inference.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the last result stable while watching the next frames", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    emitActiveEvent(runtime.emitLandmark);
    const stable = result(runtime.classifyCalls[0]!.requestId);
    runtime.emitInference(stable);
    runtime.emitLandmark(frame(20, 500_000, null));
    expect(runtime.snapshots.at(-1)).toMatchObject({ phase: "watching", stableResult: stable });
  });

  it("ignores stale inference results after shutdown", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    emitActiveEvent(runtime.emitLandmark);
    const count = runtime.snapshots.length;
    await runtime.session.close();
    runtime.emitInference(result(runtime.classifyCalls[0]!.requestId));
    runtime.emitLandmark(frame(20, 500_000, null));
    expect(runtime.snapshots).toHaveLength(count);
    expect(runtime.inference.close).toHaveBeenCalledOnce();
    expect(runtime.landmark.close).toHaveBeenCalledOnce();
  });

  it("closes both workers after partial startup failure", async () => {
    const runtime = harness();
    vi.mocked(runtime.inference.initialize).mockRejectedValueOnce(
      new Error("initialization failed"),
    );
    await runtime.session.initialize();
    expect(runtime.snapshots.at(-1)).toMatchObject({
      phase: "failed",
      failureCode: "live.recognition.initialization.failed",
    });
    expect(runtime.inference.close).toHaveBeenCalledOnce();
    expect(runtime.landmark.close).toHaveBeenCalledOnce();
  });

  it("fails closed, clears buffered data, and closes both workers", async () => {
    const runtime = harness();
    await runtime.session.initialize();
    runtime.emitLandmark(frame(0, 0, null));
    runtime.emitLandmark({
      type: "failure",
      protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
      stage: "protocol",
      code: "extraction.protocol.invalid",
      failureCount: 1,
    });

    expect(runtime.snapshots.at(-1)).toMatchObject({
      phase: "failed",
      failureCode: "extraction.protocol.invalid",
    });
    expect(Reflect.get(runtime.session, "bufferedFrames")).toHaveLength(0);
    expect(runtime.landmark.close).toHaveBeenCalledOnce();
    expect(runtime.inference.close).toHaveBeenCalledOnce();
    await runtime.session.close();
    expect(runtime.landmark.close).toHaveBeenCalledOnce();
    expect(runtime.inference.close).toHaveBeenCalledOnce();
  });
});
