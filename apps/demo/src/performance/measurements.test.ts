import { describe, expect, it } from "vitest";

import { createBenchmark } from "./benchmark";
import { distribution, measurements, type Sample } from "./measurements";
import type { TimingEvent } from "./timing";

// Clock starts at navigation. Media starts at 90 s so mixing the two clocks fails loudly.
// Two 20 FPS callbacks go missing, one frame waits in the queue, a later one is replaced.
function replay() {
  const samples: Sample[] = [];
  function at(at: number, event: TimingEvent) {
    samples.push({ at, event });
  }
  function capture(seq: number, t: number, presented: number) {
    at(t, { kind: "callback", seq, mediaMs: 90000 + t - 1100, presented });
    at(t + 3, { kind: "captured", seq });
  }
  function result(seq: number, t: number, valid = true) {
    at(t, { kind: "landmark", seq, processingMs: 12 });
    at(t + 1, { kind: "detector", seq, usable: valid, valid });
  }
  at(100, { kind: "permissionStart" });
  at(350, { kind: "permissionEnd" });
  at(1000, { kind: "ready" });
  capture(0, 1100, 40);
  at(1103, { kind: "dispatch", seq: 0 });
  result(0, 1120);
  capture(1, 1250, 43);
  at(1273, { kind: "dispatch", seq: 1 });
  capture(2, 1300, 44);
  capture(3, 1350, 45);
  at(1353, { kind: "replaced", seq: 2 });
  at(1363, { kind: "dispatch", seq: 3 });
  result(1, 1363);
  result(3, 1380, false);
  capture(4, 1400, 46);
  at(1403, { kind: "dispatch", seq: 4 });
  result(4, 1420);
  at(1421, { kind: "finalized", seq: 4, endSeq: 0 });
  at(1422, { kind: "request", requestId: 13 });
  capture(5, 1450, 47);
  at(1453, { kind: "classificationDrop", seq: 5 });
  at(1462, { kind: "reply", requestId: 13 });
  at(1465, { kind: "commit", requestId: 13 });
  at(1498, { kind: "present", requestId: 13 });
  return samples;
}

describe("deterministic source-to-screen accounting", () => {
  it("keeps a straddling stall with its source frame and the gap with the next one", () => {
    const stages = { hand: 80, pose: 40, normalization: 5, tracking: 3, path: "private" };
    const report = measurements(
      [
        { at: 500, event: { kind: "ready" } },
        { at: 5450, event: { kind: "callback", seq: 0, mediaMs: 90000, presented: 1 } },
        { at: 5452, event: { kind: "captured", seq: 0 } },
        { at: 5452, event: { kind: "dispatch", seq: 0 } },
        { at: 5500, event: { kind: "callback", seq: 1, mediaMs: 90050, presented: 2 } },
        { at: 5502, event: { kind: "captured", seq: 1 } },
        { at: 5550, event: { kind: "callback", seq: 2, mediaMs: 90150, presented: 4 } },
        { at: 5552, event: { kind: "captured", seq: 2 } },
        { at: 5552, event: { kind: "replaced", seq: 1 } },
        { at: 5584, event: { kind: "landmark", seq: 0, processingMs: 130, stages } },
        { at: 5585, event: { kind: "detector", seq: 0, valid: true, usable: true } },
        { at: 5586, event: { kind: "dispatch", seq: 2 } },
        { at: 5595, event: { kind: "landmark", seq: 2, processingMs: 2 } },
        { at: 5596, event: { kind: "detector", seq: 2, valid: false, usable: false } },
      ],
      null,
      5590,
    );
    expect(report.windows).toMatchObject([
      {
        startMs: 0,
        durationMs: 5000,
        frames: { callbacks: 1, processed: 1, replaced: 0, largeGaps: 0, processedFps: 0.2 },
        timingMs: {
          hand: { count: 1, median: 80, p95: 80, max: 80 },
          pose: { max: 40 },
          normalization: { max: 5 },
          tracking: { max: 3 },
          transport: { max: 2 },
          gap: { count: 0 },
        },
      },
      {
        startMs: 5000,
        durationMs: 90,
        frames: { callbacks: 2, processed: 1, replaced: 1, largeGaps: 1, processedFps: 1000 / 90 },
        timingMs: {
          hand: { count: 0, median: null, p95: null, max: null },
          queue: { max: 34 },
          transport: { max: 7 },
          gap: { count: 1, max: 150 },
        },
      },
    ]);
    expect(report.timingMs.transport).toEqual({ count: 2, median: 4.5, p95: 7, max: 7 });
    expect(report.frames).toMatchObject({ source: 4, replaced: 1, processed: 2, largeGaps: 1 });
    expect(JSON.stringify(report)).not.toContain("private");
  });

  it("retains empty windows and leaves disabled stage durations unmeasured", () => {
    const report = measurements(replay(), null, 11000);
    expect(report.windows).toHaveLength(2);
    expect(report.windows[1]).toMatchObject({
      durationMs: 5000,
      frames: { callbacks: 0, processed: 0, processedFps: 0, largeGaps: 0 },
      timingMs: { worker: { count: 0, median: null, p95: null, max: null } },
    });
    expect(report.timingMs.hand).toEqual({ count: 0, median: null, p95: null, max: null });
    expect(report.timingMs.transport.count).toBe(4);
  });

  it("rejects incomplete, negative, non-finite or overlapping stage data", () => {
    for (const hand of [undefined, -1, Infinity, NaN, 11]) {
      const samples = replay();
      const stageData = { hand, pose: 2, normalization: 1, tracking: 1 };
      const sample = samples.find(({ event }) => event.kind === "landmark")!;
      Object.assign(sample.event, { stages: stageData });
      expect(() => measurements(samples, null, 1500)).toThrow("benchmark.timeline.invalid");
    }
  });

  it("attributes the delays, counts each lost source frame once and correlates stalls", () => {
    const { frames, gestures, timingMs, longTasks } = measurements(
      replay(),
      [
        { start: 1120, duration: 49 },
        { start: 1130, duration: 90 },
        { start: 800, duration: 55 },
      ],
      1500,
    );
    expect(frames).toMatchObject({
      source: 8,
      callbacks: 6,
      processed: 4,
      invalid: 1,
      unusable: 1,
      missingCallbacks: 2,
      replaced: 1,
      classificationDrop: 1,
      lossPercent: 50,
      largeGaps: 1,
      processedFps: 8,
    });
    expect(gestures).toEqual({ finalized: 1, requested: 1, replied: 1, presented: 1, late: 0 });
    expect(longTasks.overlappingGaps).toBe(1);
    expect(timingMs.longTask?.max).toBe(90);
    expect(timingMs).toMatchObject({ startup: 1000, permission: 250, steady: 500 });
    expect(timingMs.gap).toEqual({ count: 3, median: 100, p95: 150, max: 150 });
    expect(timingMs.capture.p95).toBe(3);
    expect(timingMs.queue).toEqual({ count: 4, median: 5, p95: 20, max: 20 });
    expect(timingMs.worker.p95).toBe(12);
    expect(timingMs.landmark.max).toBe(90);
    expect(timingMs.detector.p95).toBe(1);
    expect(timingMs.settling.p95).toBe(321);
    expect(timingMs.inference.p95).toBe(40);
    expect(timingMs.replyToCommit.max).toBe(3);
    expect(timingMs.commitToPresentation.max).toBe(33);
    expect(timingMs.finalizationToPresentation.max).toBe(77);
    expect(timingMs.detectedEndToPresentation.max).toBe(398);
  });

  it("records losses, stale replies and unpresented results without inventing a latency", () => {
    const samples = replay().slice(0, -1);
    samples.push(
      { at: 1480, event: { kind: "unpresented", requestId: 13 } },
      { at: 1500, event: { kind: "callback", seq: 6, mediaMs: 90400, presented: 48 } },
      { at: 1501, event: { kind: "captureFailed", seq: 6 } },
      { at: 1550, event: { kind: "callback", seq: 7, mediaMs: 90450, presented: 49 } },
      { at: 1551, event: { kind: "captured", seq: 7 } },
      { at: 1552, event: { kind: "rejected", seq: 7 } },
      { at: 1600, event: { kind: "callback", seq: 8, mediaMs: 90500, presented: 50 } },
      { at: 1601, event: { kind: "captured", seq: 8 } },
      { at: 1602, event: { kind: "dispatch", seq: 8 } },
      { at: 1610, event: { kind: "failure" } },
      { at: 1611, event: { kind: "stop" } },
      { at: 1612, event: { kind: "late" } },
    );
    const result = measurements(samples, null, 1610);
    expect(result.frames).toMatchObject({
      source: 11,
      processed: 4,
      rejected: 1,
      captureFailed: 1,
      workerFailed: 1,
    });
    expect(result.gestures).toMatchObject({ late: 1, presented: 0, replied: 1 });
    expect(result.timingMs.finalizationToPresentation.p95).toBeNull();
  });

  it("can withhold expired replies before commit and rejects attempts to render them later", () => {
    const samples = replay().slice(0, -2);
    samples.push({ at: 1463, event: { kind: "unpresented", requestId: 13 } });
    const result = measurements(samples, null, 1500);
    expect(result.gestures).toMatchObject({ replied: 1, presented: 0 });
    expect(result.timingMs.replyToCommit.count).toBe(0);
    for (const kind of ["commit", "present", "unpresented"] as const) {
      expect(() =>
        measurements([...samples, { at: 1470, event: { kind, requestId: 13 } }], null, 1500),
      ).toThrow();
    }
  });

  it("leaves unobservable counts unknown and counts no hands as processed", () => {
    const result = measurements(
      [
        { at: 10, event: { kind: "ready" } },
        { at: 11, event: { kind: "callback", seq: 0, mediaMs: 99 } },
        { at: 12, event: { kind: "captured", seq: 0 } },
        { at: 14, event: { kind: "dispatch", seq: 0 } },
        { at: 18, event: { kind: "landmark", seq: 0, processingMs: 3 } },
        { at: 19, event: { kind: "detector", seq: 0, usable: false, valid: true } },
      ],
      null,
      20,
    );
    expect(result.frames).toMatchObject({
      processed: 1,
      invalid: 0,
      unusable: 1,
      source: null,
      lossPercent: null,
      missingCallbacks: null,
    });
    expect(result.longTasks).toEqual({ supported: false, overlappingGaps: null });
    expect(result.timingMs.gap.p95).toBeNull();
    expect(result.timingMs.longTask).toBeNull();
  });

  it("rejects reversed clocks, invalid stages, missing frames and duplicate outcomes", () => {
    const samples = replay();
    for (const extra of [
      { at: NaN, event: { kind: "late" } },
      { at: 100, event: { kind: "late" } },
      { at: 1500, event: { kind: "present", requestId: 13 } },
      { at: 1500, event: { kind: "commit", requestId: 12 } },
      { at: 1500, event: { kind: "replaced", seq: 3 } },
      { at: 1500, event: { kind: "dispatch", seq: 7 } },
      { at: 1500, event: { kind: "callback", seq: 6, mediaMs: 0, presented: 48 } },
      { at: 1500, event: { kind: "callback", seq: 6, mediaMs: 90400, presented: 44 } },
    ] as const) {
      expect(() => measurements([...samples, extra], null, 1600)).toThrow(
        "benchmark.timeline.invalid",
      );
    }
    expect(() => measurements(samples.slice(0, 5), null, 1300)).toThrow();
    expect(() => measurements(samples, null, 1050)).toThrow();
    expect(() => measurements(samples, [{ start: 20, duration: -1 }], 1500)).toThrow();
  });

  it("compares gaps at microsecond precision including the allowed boundary", () => {
    const samples = replay();
    const index = samples.findIndex((s) => s.event.kind === "callback" && s.event.seq === 3);
    const second = samples[index]!;
    if (second.event.kind !== "callback") throw new Error("bad fixture");
    const callback = second.event;
    samples[index] = { ...second, event: { ...callback, mediaMs: 90250.00000001 } };
    expect(measurements(samples, null, 1500).frames.largeGaps).toBe(1);
    samples[index] = { ...second, event: { ...callback, mediaMs: 90250.001 } };
    expect(measurements(samples, null, 1500).frames.largeGaps).toBe(2);
  });

  it("computes the nearest-rank p95 independently of the worst result", () => {
    expect(distribution(Array.from({ length: 20 }, (_, i) => 20 - i))).toEqual({
      count: 20,
      median: 10.5,
      p95: 19,
      max: 20,
    });
  });

  it("drains already captured work and discards private payloads before reporting", async () => {
    let now = 0;
    const { sink, control } = createBenchmark(() => now);
    const emit = (at: number, event: TimingEvent) => {
      now = at;
      sink.record(event);
    };
    for (const { at, event } of replay().slice(0, -1)) emit(at, event);
    now = 1470;
    const drain = control.drain();
    expect(sink.draining).toBe(true);
    const contaminated = {
      kind: "present",
      requestId: 13,
      localPath: "private-name",
      coordinates: [123.456],
      image: "sensitive",
    } as const;
    emit(1498, contaminated);
    await drain;
    let release!: () => void;
    sink.closing?.(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    emit(1500, { kind: "stop" });
    const report = control.finish();
    emit(1502, { kind: "late" });
    release();
    const resolved = await report;
    expect(resolved.gestures.late).toBe(1);
    expect(resolved.timingMs.steady).toBe(470);
    expect(resolved.timingMs.detectedEndToPresentation.p95).toBe(398);
    expect(JSON.stringify(resolved)).not.toMatch(
      /private-name|123\.456|sensitive|requestId|mediaMs|coordinates|localPath/,
    );
    await expect(control.finish()).rejects.toThrow("alreadyFinished");
  });

  it("does not claim success on interrupted or stalled runs", async () => {
    let t = 0;
    const { sink, control } = createBenchmark(() => (t += 6000));
    sink.record({ kind: "ready" });
    sink.record({ kind: "callback", seq: 0, mediaMs: 0 });
    await expect(control.drain()).rejects.toThrow("drain.timeout");
    const interrupted = createBenchmark();
    interrupted.sink.record({ kind: "failure" });
    await expect(interrupted.control.drain()).rejects.toThrow("interrupted");
  });
});
