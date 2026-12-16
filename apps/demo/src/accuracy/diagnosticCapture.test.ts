import { describe, expect, it } from "vitest";
import { DesktopEventDetector } from "../inference/desktopEvents";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import {
  LANDMARK_WORKER_PROTOCOL_VERSION,
  absentBodyAnchors,
  absentHandSlots,
  type LandmarkFrameMessage,
} from "../landmarks/protocol";
import { DiagnosticCapture } from "./diagnosticCapture";
import { GuidedTest } from "./guidedTest";
import { discardedSegments } from "./observationQuality";

const models = ["desktop-dense", "desktop-tcn"] as const;

function sample(seq: number, x: number | null): LandmarkFrameMessage {
  const [empty, second] = absentHandSlots();
  const first =
    x === null
      ? empty
      : {
          ...empty,
          detectorIndex: 0,
          present: true,
          imageLandmarks: Array.from({ length: 21 }, (_, i) => ({
            x,
            y: i / 100,
            z: -i / 200,
            visibility: null,
            presence: null,
          })),
        };
  return {
    type: "frame",
    protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
    frameId: seq,
    relativeTimestampUs: Math.round((seq * 1e6) / 30),
    taskTimestampMs: Math.floor((seq * 1000) / 30),
    valid: true,
    hands: [first, second],
    bodyAnchors: absentBodyAnchors(),
    processingMs: 1,
    failureCount: 0,
    failureCode: null,
    invalidReason: null,
  };
}

function run() {
  const capture = new DiagnosticCapture(models);
  const detector = new DesktopEventDetector();
  const test = new GuidedTest(models, () => 1);
  let seq = 0;
  function push(x: number | null, gap = false) {
    const frame = sample(seq++, x);
    test.record({
      kind: "callback",
      seq: frame.frameId,
      mediaMs: frame.relativeTimestampUs / 1000,
    });
    const event = detector.push(frame, test.observer(), gap);
    test.record({ kind: "detector", seq: frame.frameId, valid: true, usable: x !== null });
    if (event && event !== "overflow")
      test.record({
        kind: "finalized",
        seq: frame.frameId,
        startSeq: event.frames[0]!.frameId,
        endSeq: event.frames.at(-1)!.frameId,
      });
  }
  function reply(requestId: number, present = true) {
    const result: CandidateInferenceResult = {
      type: "result",
      requestId,
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      backend: "wasm",
      bundle: { id: models[0], version: "1" },
      decision: { kind: "target", label: "hello", confidence: 0.81 },
      reason: "accepted_target",
      comparisons: [
        {
          modelId: models[1],
          decision: { kind: "target", label: "yes", confidence: 0.62 },
          reason: "accepted_target",
        },
      ],
      rankedScores: [],
      timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 1, totalMs: 4 },
    };
    test.record({ kind: "request", requestId });
    test.observer()?.result(result);
    if (present) test.commit(result);
    test.record({ kind: present ? "present" : "unpresented", requestId });
  }
  function moving() {
    for (let i = 0; i <= 12; i++) push(i * 0.02);
  }
  function settle() {
    for (let i = 0; i < 6; i++) push(null);
  }
  return { test, capture, push, moving, settle, reply };
}

describe("private attempt review", () => {
  it("keeps the true input and later missing-hand tail separate and exports exactly the same summary", () => {
    function runOnce(enabled: boolean) {
      const { test, capture, push, moving, settle, reply } = run();
      expect(test.observer()).toBeUndefined();
      test.begin(enabled ? capture : undefined);
      push(null);
      test.open("hello");
      moving();
      test.close();
      settle();
      reply(7);
      push(null);
      expect(capture.attempts).toEqual([]);
      const summary = test.finish();
      expect(test.observer()).toBeUndefined();
      return { capture, summary };
    }
    const off = runOnce(false);
    const on = runOnce(true);
    expect(off.capture.attempts).toEqual([]);
    expect(on.summary).toEqual(off.summary);
    const attempt = on.capture.attempts[0]!;
    expect(attempt.clips).toEqual([
      {
        first: 4,
        last: 13,
        finalized: 19,
        count: 10,
        inPrompt: true,
        status: "presented",
        predictions: [
          { modelId: models[0], label: "hello", score: 0.81, reason: "accepted_target" },
          { modelId: models[1], label: "yes", score: 0.62, reason: "accepted_target" },
        ],
      },
    ]);
    expect(attempt.issues.join()).toContain("wrong sign");
    const { frames } = attempt;
    expect(frames[0]?.xyz).toBeNull();
    expect(frames[2]?.markers).toContain("Arming");
    expect(frames[4]?.markers).toContain("Clip start");
    expect(frames[13]?.markers).toContain("Last retained");
    expect(frames[14]?.markers).toContain("Hand lost");
    expect(frames[19]?.markers).toContain("Finalized");
    expect(frames[20]?.cooldown).toBe(true);
    const xyz = frames[4]!.xyz!;
    expect(xyz).toHaveLength(63);
    expect(xyz[62]).toBeCloseTo(-0.1);
    on.capture.clear();
    expect(xyz.every((n) => n === 0)).toBe(true);
    expect(on.capture.attempts).toEqual([]);
  });

  it("identifies rejected and unfinished segments, resets, lost hands and unknown misses", () => {
    const { test, capture, push, settle, moving } = run();
    test.begin(capture);
    test.open("yes");
    for (const x of [0, 0.02, 0.04, 0.06]) push(x);
    settle();
    moving();
    push(null, true);
    test.close();
    test.open("no");
    push(null);
    test.close();
    test.open("hello");
    push(0);
    push(0);
    test.close();
    test.open("please");
    moving();
    test.close();
    test.open("thank_you");
    push(0.4);
    expect(test.finish().attempts).toBe(4);
    expect(capture.attempts).toHaveLength(4);
    const [short, absent, still, partial] = capture.attempts;
    expect(discardedSegments(short!)).toEqual(["short", "gap"]);
    expect(discardedSegments(absent!)).toEqual([]);
    expect(discardedSegments(partial!)).toEqual(["unfinished"]);
    const marks = short!.frames.flatMap((f) => f.markers);
    expect(marks).toContain("Discarded · too short");
    expect(marks).toContain("Reset · timestamp gap");
    expect(absent!.issues.join()).toContain("No hand tracked");
    expect(still!.issues.join()).toContain("unknown");
    expect(partial!.issues.join()).toContain("unfinished");
  });

  it("separates an excluded preview gesture from an unpresented reply and a false activation", () => {
    const { test, capture, push, moving, settle, reply } = run();
    moving();
    test.begin(capture);
    push(0.3);
    settle();
    reply(1);
    test.open("movement");
    settle();
    moving();
    settle();
    reply(2, false);
    settle();
    moving();
    settle();
    reply(3);
    test.close();
    expect(test.finish().models[0]!.movement).toBe(1);
    const attempt = capture.attempts[0]!;
    expect(attempt.frames[0]?.seq).toBe(13);
    expect(attempt.frames[0]?.markers).toContain("Clip already in progress");
    expect(attempt.clips.map((c) => [c.inPrompt, c.status])).toEqual([
      [false, "presented"],
      [true, "unpresented"],
      [true, "presented"],
    ]);
    expect(attempt.issues.join()).toContain("False activation");
    expect(attempt.issues.join()).toContain("no visible result");
  });

  it("shows context around missing frames and bounds each prompt independently", () => {
    const { test, capture, push } = run();
    test.begin(capture);
    push(0.1);
    test.open("yes");
    test.close();
    push(0.2);
    test.open("hello");
    for (let i = 0; i < 1000; i++) push(0.2);
    test.close();
    test.open("please");
    push(0.3);
    test.close();
    test.finish();
    const [empty, long, next] = capture.attempts;
    expect(empty!.issues.join()).toContain("No processed frames");
    expect(empty!.frames.map((f) => f.seq)).toEqual([0, 1]);
    expect(long!.truncated).toBe(true);
    expect(long!.frames.length).toBeLessThan(250);
    expect(next!.truncated).toBe(false);
    expect(next!.frames[0]?.seq).toBe(1002);
  });

  it("seals a review at each pause and keeps earlier attempts unchanged until discard", () => {
    const { test, capture, moving, settle, reply, push } = run();
    test.begin(capture);
    test.open("hello");
    moving();
    test.close();
    settle();
    reply(1);
    test.pause();
    const first = capture.attempts[0]!;
    const saved = JSON.stringify(first);
    expect(test.observer()).toBeUndefined();
    expect(first.clips[0]?.status).toBe("presented");
    test.resume();
    push(null);
    test.open("yes");
    push(null);
    test.close();
    test.pause();
    expect(test.finish().models[0]).toMatchObject({ correct: 1, missed: 1 });
    expect(capture.attempts).toHaveLength(2);
    expect(JSON.stringify(capture.attempts[0])).toBe(saved);
    expect(capture.attempts[1]?.frames[0]).toMatchObject({ seq: 19, gapUs: null });
    expect(capture.attempts[1]?.clips).toEqual([]);
    capture.clear();
    expect(first.frames.every((frame) => !frame.xyz?.some((value) => value !== 0))).toBe(true);
    expect(capture.attempts).toHaveLength(0);
  });

  it("preserves a finalized clip that could not be sent for classification", () => {
    const { test, capture, moving, settle } = run();
    test.begin(capture);
    test.open("please");
    moving();
    settle();
    test.close();
    expect(test.finish().models[0]?.missed).toBe(1);
    const attempt = capture.attempts[0]!;
    expect(attempt.clips[0]).toMatchObject({ status: "not submitted", predictions: [] });
    expect(attempt.issues.join()).toContain("not submitted");
  });
});
