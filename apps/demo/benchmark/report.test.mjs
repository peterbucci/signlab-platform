import assert from "node:assert/strict";
import { test } from "node:test";

import { measurements } from "../src/performance/measurements.ts";
import { aggregatePass } from "./report.mjs";

function pass() {
  const samples = [
    { kind: "ready" },
    { kind: "callback", seq: 0, mediaMs: 42 },
    { kind: "captured", seq: 0 },
    { kind: "dispatch", seq: 0 },
    { kind: "landmark", seq: 0, processingMs: 0.5 },
    { kind: "detector", seq: 0, valid: true, usable: false },
  ].map((event, index) => ({ event, at: index + 1 }));
  return measurements(samples, null, 10);
}

test("report only emits approved aggregate fields at every depth", () => {
  const result = pass();
  const expected = structuredClone(result);
  result.path = "private/file";
  result.frames.coordinates = [0.5, 0.5];
  result.frames.raw = new Uint8Array([1, 2, 3]);
  result.gestures.requestId = 9182;
  result.longTasks.stacks = ["call stack"];
  result.timingMs.timestamp = 99;
  result.timingMs.queue.workerId = 42;
  result.windows[0].samples = [{ seq: 2, at: 40 }];
  result.windows[0].frames.names = ["private"];
  result.windows[0].timingMs.hand.raw = [1, 2];
  result.windows[0].timingMs.localPath = "private/file";
  assert.deepEqual(aggregatePass(result), expected);
  assert.equal(expected.frames.source, null);
  assert.equal(expected.timingMs.longTask, null);
});

test("report reconciles window counts and stage samples before export", () => {
  const result = pass();
  const window = result.windows[0];
  window.durationMs += 1;
  assert.throws(() => aggregatePass(result), /benchmark\.window/);
  window.durationMs -= 1;
  window.frames.callbacks += 1;
  assert.throws(() => aggregatePass(result), /benchmark\.window\.total/);
  window.frames.callbacks -= 1;
  window.timingMs.transport.count = 2;
  assert.throws(() => aggregatePass(result), /benchmark\.window\.samples/);
  result.windows = [];
  assert.throws(() => aggregatePass(result), /benchmark\.windows/);
});

test("report rejects malformed or impossible durations and nested content", () => {
  for (const invalid of [NaN, Infinity, -1, null, "local/path", [3], { x: 5, y: 3 }]) {
    const result = pass();
    result.timingMs.capture.median = invalid;
    assert.throws(() => aggregatePass(result), /benchmark\./);
  }
  const result = pass();
  result.timingMs.capture.p95 = 100;
  assert.throws(() => aggregatePass(result), /benchmark\.distribution/);
  const permission = pass();
  permission.timingMs.permission = permission.timingMs.startup + 1;
  assert.throws(() => aggregatePass(permission), /benchmark\./);
});
