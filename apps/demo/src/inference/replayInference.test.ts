/// <reference types="node" />
// @vitest-environment node

import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import corrected from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v2.json";
import catalog from "../../resources/comparison-models-v1.json";
import { installedModels, type ModelId } from "../modelBundle/comparisonModels";
import type { CandidateInferenceWorkerInput } from "./candidateInferenceProtocol";
import { CandidateInferenceSession } from "./candidateInferenceSession";
import { liveDesktopPlan } from "./desktopPreprocessing";
import { prepareReplayInference, prepareReplayWorker } from "./replayInference";

const frames = Array.from({ length: 10 }, (_, i) => ({
  seq: 20 + i * 2,
  timeUs: 200_000 + i * 50_000,
  xyz: Array.from({ length: 63 }, (_, j) => (i + j * j) / 5000),
}));

// Use the real client, loader, integrity checks, worker session and scorer.
// Substitute checkpoint bytes and engine outputs only within this test.
const original = structuredClone(catalog);
function setup(...models: ModelId[]) {
  installedModels.push(...models);
  for (const id of models) {
    catalog[id] = {
      ...original[id],
      bytes: id.length,
      sha256: "sha256:" + createHash("sha256").update(id).digest("hex"),
    };
  }
  const fetch = vi.fn((path: string) =>
    Promise.resolve(new Response(path.slice("/comparison/".length, -5))),
  );
  vi.stubGlobal("fetch", fetch);
  const run = vi.fn((id: string, values: Float32Array) => {
    expect(values).toHaveLength(30 * 126);
    return Promise.resolve(id === "desktop-dense" ? [0.4, 0, 0.4, 0.2, 0] : [0, 0, 0, 0, 1]);
  });
  const close = vi.fn();
  let clock = 0;
  class Worker extends EventTarget {
    private session = new CandidateInferenceSession(
      (_bytes, id) => Promise.resolve({ run: (values) => run(id, values), close }),
      (data) => this.dispatchEvent(new MessageEvent("message", { data })),
      () => ++clock,
    );
    postMessage(message: CandidateInferenceWorkerInput) {
      void this.session.handle(message);
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", Worker);
  const controller = new AbortController();
  return { fetch, run, close, controller, start: () => prepareReplayInference(controller.signal) };
}

afterEach(() => {
  installedModels.length = 0;
  Object.assign(catalog, structuredClone(original));
  vi.useRealTimers();
});

describe("offline desktop replay", () => {
  it("passes through all scores for the requested parity model without loading peers", async () => {
    const { fetch, controller, close } = setup("desktop-dense", "desktop-lstm");
    const worker = await prepareReplayWorker(controller.signal, {
      primary: "desktop-dense",
      compare: false,
    });
    const result = await worker.predict(frames, liveDesktopPlan);
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.rankedScores.map((row) => row.confidence)).toEqual([0.4, 0.4, 0.2, 0, 0]);
    expect(result.experimental).toBeUndefined();
    worker.dispose();
    expect(close).toHaveBeenCalledOnce();
  });

  it("loads once, shares each tensor and reports per-engine times and first maxima", async () => {
    const { fetch, run, close, start } = setup("desktop-dense", "desktop-tcn", "desktop-lstm");
    const worker = await start();
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mockClear();
    for (let i = 0; i < 2; i++) {
      const result = await worker.predict(frames, liveDesktopPlan);
      expect(result).toEqual([
        { modelId: "desktop-dense", label: "hello", score: 0.4, inferenceMs: 1 },
        { modelId: "desktop-tcn", label: "yes", score: 1, inferenceMs: 1 },
        { modelId: "desktop-lstm", label: "yes", score: 1, inferenceMs: 1 },
      ]);
      const calls = run.mock.calls.slice(i * 3);
      expect(calls[0]![1]).toBe(calls[1]![1]);
      expect(calls[1]![1]).toBe(calls[2]![1]);
    }
    worker.dispose();
    worker.dispose();
    expect(close).toHaveBeenCalledTimes(3);
    expect(fetch).not.toHaveBeenCalled();
    await expect(worker.predict(frames, liveDesktopPlan)).rejects.toThrow();
  });

  it("supports a single installed checkpoint and fails closed on altered plans", async () => {
    const { run, start } = setup("desktop-tcn");
    const worker = await start();
    for (const plan of [
      corrected,
      { ...liveDesktopPlan, reference_landmark: 8 },
      { ...liveDesktopPlan, format: "unknown" },
    ]) {
      await expect(worker.predict(frames, plan)).rejects.toThrow(
        "comparison.preprocessing.invalid",
      );
    }
    expect(run).not.toHaveBeenCalled();
    expect(await worker.predict(frames, liveDesktopPlan)).toEqual([
      { modelId: "desktop-tcn", label: "yes", score: 1, inferenceMs: 1 },
    ]);
    worker.dispose();
  });

  it.each([
    { labels: ["yes", "no", "please", "thank_you", "hello"] },
    { decisionPolicy: "calibrated" },
    { preprocessing: corrected.format },
  ])("rejects an incompatible peer contract and releases loaded engines", async (change) => {
    const { start, close } = setup("desktop-dense", "desktop-lstm");
    Object.assign(catalog["desktop-lstm"], change);
    await expect(start()).rejects.toThrow("replay.worker.stopped");
    expect(close).toHaveBeenCalledOnce();
  });

  it("rejects a missing observation without classifying a substitute", async () => {
    const { start, run, close } = setup("desktop-lstm");
    const worker = await start();
    const invalid = frames.map((f, i) => (i === 1 ? { ...f, xyz: null } : f));
    await expect(worker.predict(invalid, liveDesktopPlan)).rejects.toThrow("replay.worker.stopped");
    expect(run).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("cancels an outstanding prediction and ignores late results", async () => {
    const { start, controller, close } = setup("desktop-dense");
    const worker = await start();
    const pending = worker.predict(frames, liveDesktopPlan);
    controller.abort();
    await expect(pending).rejects.toThrow("replay.worker.stopped");
    expect(close).toHaveBeenCalledOnce();
  });

  it("bounds a stalled setup", async () => {
    vi.useFakeTimers();
    const { start, fetch } = setup("desktop-dense");
    fetch.mockImplementation(() => new Promise(() => {}));
    const pending = start();
    vi.advanceTimersByTime(30_000);
    await expect(pending).rejects.toThrow("replay.worker.stopped");
  });
});
