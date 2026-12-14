import { describe, expect, it } from "vitest";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceResult,
} from "../inference/candidateInferenceProtocol";
import { GuidedTest, gestures, planTest, type FirstPredictions, type Gesture } from "./guidedTest";

const ids = ["desktop-dense", "desktop-tcn", "desktop-lstm"] as const;

function result(requestId: number, label: Gesture = "hello"): CandidateInferenceResult {
  const decision = { kind: "target", label, confidence: 0.92 } as const;
  return {
    type: "result",
    protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    requestId,
    decision,
    bundle: { id: ids[0], version: "1" },
    backend: "wasm",
    reason: "accepted_target",
    rankedScores: [{ label, confidence: 0.92 }],
    timings: { preprocessingMs: 1, inferenceMs: 2, decisionMs: 1, totalMs: 4 },
    comparisons: ids.map((modelId, i) => ({
      modelId,
      decision: i === 1 ? { ...decision, label: "no" } : decision,
      reason: "accepted_target",
    })),
  };
}

function harness() {
  let now = 0;
  const test = new GuidedTest(ids, () => now);
  const callback = (seq: number, presented?: number) =>
    test.record({ kind: "callback", seq, presented, mediaMs: seq * 33 });
  function detect(seq: number, startSeq = seq, label: Gesture = "hello") {
    callback(seq, seq + 1);
    test.record({ kind: "detector", seq, usable: true, valid: true });
    test.record({ kind: "finalized", startSeq, seq, endSeq: seq });
    test.record({ kind: "request", requestId: seq });
    test.commit(result(seq, label));
    now += 20;
    test.record({ kind: "present", requestId: seq });
  }
  return {
    test,
    callback,
    detect,
    elapse: (ms: number) => {
      now += ms;
    },
  };
}

describe("guided test", () => {
  it("shuffles ten balanced rounds with five idle and five unrelated movement checks", () => {
    const plan = planTest(() => 0.25);
    expect(plan).toHaveLength(60);
    expect(plan).not.toEqual(planTest(() => 0.9));
    for (let i = 0; i < 10; i++) {
      expect(plan.slice(i * 6, i * 6 + 5).sort()).toEqual(gestures);
      expect(plan[i * 6 + 5]).toBe(i % 2 ? "movement" : "idle");
    }
  });
  it("keeps misses in the denominator and never rewards a second guess", () => {
    const { test, detect, elapse } = harness();
    test.begin();
    test.open("hello");
    detect(0);
    detect(1, 1, "no");
    test.close();
    test.open("yes");
    test.close();
    test.open("idle");
    elapse(3980);
    detect(2);
    test.close();
    test.open("movement");
    detect(3);
    test.close();
    test.open("no");
    detect(4);
    const report = test.finish();
    expect(report).toMatchObject({ attempts: 2, controls: 2, idleMs: 4000, complete: false });
    expect(report.models[0]).toMatchObject({
      correct: 1,
      wrong: 0,
      missed: 1,
      extra: 1,
      falseActivations: 2,
      idle: 1,
      movement: 1,
    });
    expect(report.models[1]).toMatchObject({ correct: 0, wrong: 1, missed: 1, extra: 1 });
    expect(report.models[1]?.bySign[0]?.predictions.no).toBe(1);
    expect(report.models[2]?.bySign[0]?.predictions.hello).toBe(1);
    expect(report.finalizationToPresentationMs).toMatchObject({ p95: 20, count: 4 });
    expect(JSON.stringify(report)).not.toMatch(
      /requestId|confidence|seq|landmarks|framesPerTrial|timestamp/i,
    );
  });
  it("scores delayed decisions against their original prompt and ignores warmup, transitions and unpainted replies", () => {
    const { test, callback, detect } = harness();
    callback(0, 1);
    test.begin();
    callback(1, 2);
    test.open("hello");
    detect(2, 0);
    detect(3, 1);
    test.close();
    test.open("no");
    detect(4, 2);
    test.record({ kind: "finalized", startSeq: 4, seq: 4, endSeq: 4 });
    test.record({ kind: "request", requestId: 5 });
    test.commit(result(5, "no"));
    test.record({ kind: "unpresented", requestId: 5 });
    test.record({ kind: "present", requestId: 5 });
    test.close();
    const report = test.finish();
    expect(report.models[0]).toMatchObject({ correct: 1, wrong: 0, extra: 0, missed: 1 });
    expect(report.models[0]?.bySign[1]?.missed).toBe(1);
    expect(report.finalizationToPresentationMs.count).toBe(1);
  });
  it("publishes only the first visible label per model for the current prompt", () => {
    const { test, detect, callback } = harness();
    const changes: FirstPredictions[] = [];
    test.begin(undefined, (change) => changes.push(change));
    test.open("hello");
    callback(0, 1);
    test.record({ kind: "finalized", startSeq: 0, seq: 0, endSeq: 0 });
    test.record({ kind: "request", requestId: 0 });
    test.commit({ ...result(0), comparisons: [] });
    expect(changes).toEqual([]);
    test.record({ kind: "present", requestId: 0 });
    detect(1, 1, "yes");
    detect(2, 2, "please");
    test.close();
    test.open("no");
    detect(3, 2, "no");
    expect(changes).toEqual([
      { index: 0, labels: { "desktop-dense": "hello" } },
      {
        index: 0,
        labels: { "desktop-dense": "hello", "desktop-tcn": "no", "desktop-lstm": "yes" },
      },
    ]);
    test.close();
    detect(4, 3, "no");
    expect(changes.at(-1)).toMatchObject({ index: 1, labels: { "desktop-dense": "no" } });
    expect(test.finish().models[0]).toMatchObject({ correct: 2, extra: 3, missed: 0 });
  });

  it("excludes review time, canceled frames, skipped preview frames and stale results", () => {
    const { test, callback, elapse } = harness();
    test.begin();
    test.open("yes");
    callback(0, 1);
    test.record({ kind: "detector", seq: 0, usable: true, valid: true });
    test.record({ kind: "finalized", seq: 0, startSeq: 0, endSeq: 0 });
    test.record({ kind: "request", requestId: 1 });
    test.close();
    callback(1, 2);
    elapse(500);
    test.pause();
    expect(test.resumeSeq).toBe(2);
    elapse(90_000);
    test.resume();
    test.commit(result(1, "yes"));
    test.record({ kind: "present", requestId: 1 });
    test.record({ kind: "detector", seq: 1, usable: true, valid: true });
    test.open("no");
    callback(2, 2703);
    test.record({ kind: "detector", seq: 2, usable: true, valid: true });
    test.close();
    elapse(500);
    test.pause();
    elapse(60_000);
    const report = test.finish();
    expect(report.durationMs).toBe(1000);
    expect(report.frames).toEqual({ processed: 2, processedFps: 2, dropped: 0, pending: 0 });
    expect(report.models[0]).toMatchObject({ correct: 0, missed: 2, extra: 0 });
  });

  it("counts skipped callbacks separately from replacements and frames still in flight", () => {
    const { test, callback, elapse } = harness();
    callback(0, 1);
    test.begin();
    callback(1, 25);
    test.record({ kind: "detector", seq: 1, usable: false, valid: true });
    callback(2, 28);
    test.record({ kind: "replaced", seq: 2 });
    callback(3, 29);
    elapse(500);
    expect(test.finish().frames).toEqual({ processed: 1, processedFps: 2, dropped: 3, pending: 1 });
  });
  it("reports unknown loss when the source counter is absent and no invented latency", () => {
    const { test, callback } = harness();
    test.begin();
    callback(0);
    for (const cue of planTest()) {
      test.open(cue);
      test.close();
    }
    const report = test.finish();
    expect(report).toMatchObject({
      complete: true,
      attempts: 50,
      controls: 10,
      frames: { dropped: null },
      finalizationToPresentationMs: { p95: null },
    });
    expect(report.models.every((m) => m.missed === 50)).toBe(true);
  });
});
