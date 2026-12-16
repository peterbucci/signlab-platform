import { describe, expect, it } from "vitest";
import { DesktopEventDetector } from "../inference/desktopEvents";
import {
  absentBodyAnchors,
  absentHandSlots,
  LANDMARK_WORKER_PROTOCOL_VERSION,
  type LandmarkFrameMessage,
} from "../landmarks/protocol";
import { recipes, replayTimeline } from "./boundaryDetector";
import { DiagnosticCapture } from "./diagnosticCapture";
import { diagnosticExport } from "./diagnosticExport";
import { parseDiagnostics } from "./diagnosticImport";

const live = recipes[0]!;
const preRoll = recipes.find((r) => r.id === "pre-roll-3")!;
const bridge = recipes.find((r) => r.id === "bridge-pause")!;
const period = 33000;

// Produce the baseline through the actual camera-independent live detector and
// capture, including its float32 conversions and overlapping review context.
function recording() {
  const detector = new DesktopEventDetector();
  const models = ["desktop-dense"] as const;
  const capture = new DiagnosticCapture(models);
  capture.begin(0);
  let seq = 0;
  let timeUs = 0;
  let position = 0;
  let number = 0;

  function push(count: number, dx: number | null = 0, stepUs = period) {
    for (let i = 0; i < count; i++) {
      const [slot, second] = absentHandSlots();
      position += dx ?? 0;
      timeUs += stepUs;
      const hand =
        dx === null
          ? slot
          : {
              ...slot,
              detectorIndex: 0,
              present: true,
              imageLandmarks: Array.from({ length: 21 }, (_, j) => ({
                x: position,
                y: j / 100,
                z: j / 200,
                visibility: null,
                presence: null,
              })),
            };
      const frame: LandmarkFrameMessage = {
        type: "frame",
        protocolVersion: LANDMARK_WORKER_PROTOCOL_VERSION,
        frameId: seq,
        relativeTimestampUs: timeUs,
        taskTimestampMs: timeUs / 1000,
        hands: [hand, second],
        bodyAnchors: absentBodyAnchors(),
        processingMs: 1,
        valid: true,
        failureCount: 0,
        failureCode: null,
        invalidReason: null,
      };
      const event = detector.push(frame, capture, stepUs > 100000);
      if (event && event !== "overflow") {
        capture.record({
          kind: "finalized",
          seq,
          startSeq: event.frames[0]!.frameId,
          endSeq: event.frames.at(-1)!.frameId,
        });
        capture.record({ kind: "request", requestId: seq });
      }
      seq++;
    }
  }
  return {
    push,
    open: () => capture.open("hello", seq, ++number),
    close: () => capture.close(seq - 1),
    resume() {
      capture.checkpoint();
      detector.reset();
      capture.resume(seq);
    },
    finish() {
      capture.finish();
      return parseDiagnostics(diagnosticExport(capture.attempts, models));
    },
  };
}

describe("causal boundary sweep", () => {
  it("matches the live detector on consecutive signs, sparse input and shared context", () => {
    const r = recording();
    r.push(1);
    r.open();
    r.push(5, 0.02);
    r.push(1, null);
    r.push(7, 0.02);
    r.close();
    r.push(6, null);
    r.push(5);
    r.open();
    r.push(11, 0.02);
    r.push(6);
    r.close();
    const data = r.finish();
    const result = replayTimeline(data, live);
    expect(result.frames.size).toBe(42);
    expect(result.clips).toHaveLength(2);
    for (const [i, attempt] of data.attempts.entries()) {
      const { first, last, finalized, inputSeq } = attempt.clips.find((c) => c.inPrompt)!;
      expect(result.clips[i]).toMatchObject({
        first,
        trigger: first,
        last,
        finalized,
        inputSeq,
        waitUs: 6 * period,
      });
      expect(result.exclusion(attempt)).toBeNull();
      expect(result.traceMismatches(attempt)).toBe(0);
    }
    expect(result.clips[0]!.inputSeq).not.toContain(6);
    expect(result.clips[0]!.last).toBeLessThan(result.clips[0]!.finalized);
    expect(result.clips[1]!.last).toBe(result.clips[1]!.finalized);
    data.attempts.reverse();
    expect(replayTimeline(data, live).clips).toEqual(result.clips);
  });

  it("recomputes from XYZ and counts a three-frame prefix without using prompt edges", () => {
    const r = recording();
    r.push(1);
    r.open();
    r.push(11, 0.02);
    r.push(8);
    r.close();
    const data = r.finish();
    const attempt = data.attempts[0]!;
    expect(replayTimeline(data, live).clips[0]).toMatchObject({ first: 3, trigger: 3 });
    const saved = replayTimeline(data, preRoll).clips;
    expect(saved[0]).toMatchObject({ first: 0, trigger: 3 });
    attempt.cue = "movement";
    attempt.first = 4;
    attempt.last = 5;
    for (const f of attempt.frames) f.motion = 0;
    expect(replayTimeline(data, preRoll).clips).toEqual(saved);
    attempt.frames[4]!.retained = false;
    expect(replayTimeline(data, live).traceMismatches(attempt)).toBe(1);
  });

  it("bridges brief pauses causally and charges the last waiting frame at its actual time", () => {
    const r = recording();
    r.open();
    r.push(1);
    r.push(10, 0.02);
    r.push(7);
    r.push(12, 0.02);
    r.push(8);
    r.push(1, 0, 60000);
    r.close();
    const data = r.finish();
    expect(replayTimeline(data, live).clips).toHaveLength(2);
    const result = replayTimeline(data, bridge);
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0]).toMatchObject({
      first: 3,
      lastMotion: 29,
      last: 35,
      finalized: 38,
      waitUs: 8 * period + 60000,
    });
    expect(result.clips[0]!.inputSeq).toContain(17);
    data.attempts[0]!.frames.pop();
    expect(replayTimeline(data, bridge).exclusion(data.attempts[0]!)).toBe("unfinished");
  });

  it("sweeps one parameter at a time on marginal motion and a second sign", () => {
    const r = recording();
    r.open();
    r.push(1);
    r.push(12, 0.0084); // Mean XYZ change 0.0028, below the live start threshold.
    r.push(12);
    r.push(12, 0.02);
    r.push(6, 0.0054); // Mean change 0.0018, still moving at the live threshold.
    r.push(6);
    r.push(18, 0.01);
    r.push(9);
    r.close();
    const data = r.finish();
    const replay = (id: string) =>
      replayTimeline(
        data,
        recipes.find((r) => r.id === id)!,
      ).clips;
    expect(replay("live").map((c) => c.first)).toEqual([27, 56]);
    expect(replay("lower-start")[0]!.first).toBe(3);
    expect(replay("higher-end")[0]!.finalized).toBe(42);
    expect(replay("start-2")[0]!.first).toBe(26);
    expect(replay("settle-4")[0]!.finalized).toBe(46);
    expect(replay("cooldown-2")[1]!.first).toBe(53);
  });

  it("distinguishes a skipped callback from contradictory timestamps between windows", () => {
    const r = recording();
    r.open();
    r.push(3);
    r.close();
    r.open();
    r.push(3);
    r.close();
    const data = r.finish();
    const next = data.attempts[1]!;
    const first = next.frames[0]!;
    first.gapUs = period / 2;
    expect(() => replayTimeline(data, live)).toThrow(/source continuity/);
    first.gapUs = 2 * period;
    next.first++;
    next.last++;
    for (const frame of next.frames) {
      frame.seq++;
      frame.timeUs += period;
    }
    const result = replayTimeline(data, live);
    expect([...result.frames.keys()]).toEqual([0, 1, 2, 4, 5, 6]);
    expect(result.exclusion(next)).toBeNull();
    expect(result.clips).toHaveLength(0);
  });

  it("rejects interrupted starts, primes on valid gaps and resets after review", () => {
    const r = recording();
    r.open();
    r.push(1);
    r.push(10, 0.02);
    r.push(1, 0, 101000);
    r.push(12, 0.02);
    r.push(6);
    r.close();
    r.resume();
    r.open();
    r.push(12, 0.02);
    r.push(6);
    r.close();
    const data = r.finish();
    const result = replayTimeline(data, live);
    expect(result.clips.map((c) => c.first)).toEqual([14, 33]);
    expect(replayTimeline(data, preRoll).clips.map((c) => c.first)).toEqual([11, 30]);
    for (const a of data.attempts) {
      expect(result.exclusion(a)).toBeNull();
      expect(result.traceMismatches(a)).toBe(0);
    }
    data.attempts[0]!.frames[11]!.reset = false;
    expect(replayTimeline(data, live).traceMismatches(data.attempts[0]!)).toBe(1);
  });

  it("separates an unknown start, a later quiet control, an unfinished clip and a truncated prompt", () => {
    const r = recording();
    r.push(1);
    r.open();
    r.push(10, 0.02);
    r.close();
    r.push(20);
    r.open();
    r.push(5);
    r.close();
    r.open();
    r.push(8, 0.02);
    r.close();
    const data = r.finish();
    data.attempts[0]!.frames.splice(0, 5);
    const result = replayTimeline(data, live);
    expect(data.attempts.map((a) => result.exclusion(a))).toEqual([
      "insufficientHistory",
      null,
      "unfinished",
    ]);
    expect(result.clips).toHaveLength(0);
    data.attempts[1]!.truncated = true;
    expect(result.exclusion(data.attempts[1]!)).toBe("truncated");
  });
});
