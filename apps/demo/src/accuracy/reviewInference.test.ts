import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import overload from "../../resources/live-overload-v1.json";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION as protocolVersion,
  type CandidateInferenceResult,
  type CandidateInferenceWorkerInput,
  type CandidateInferenceWorkerOutput,
} from "../inference/candidateInferenceProtocol";
import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import { installedModels, loadSelectedModels } from "../modelBundle/comparisonModels";
import { ReviewInference } from "./reviewInference";

vi.mock("../modelBundle/comparisonModels", () => {
  const installedModels = ["desktop-dense", "desktop-tcn", "desktop-lstm"];
  return {
    installedModels,
    loadSelectedModels: vi.fn(() =>
      Promise.resolve(
        installedModels.map((modelId) => ({ modelId, modelBuffer: new ArrayBuffer(1) })),
      ),
    ),
  };
});

const bundle = {
  id: "desktop-dense",
  version: "1",
  selection: { primary: "desktop-dense", compare: true },
} as const;
const frames = Array.from({ length: 10 }, (_, seq) => ({
  seq,
  timeUs: seq * 33_000,
  xyz: Array.from({ length: 63 }, (_, j) => (seq + j) / 100),
}));
const input = {
  frames: [],
  sourceMirrorState: "not_mirrored",
  quality: { timestampDiscontinuityCount: 0, gaps: [] },
} as const;

function result(requestId: number): CandidateInferenceResult {
  const decision = { kind: "target", label: "hello", confidence: 0.91 } as const;
  return {
    type: "result",
    protocolVersion,
    bundle,
    backend: "wasm",
    requestId,
    decision,
    reason: "accepted_target",
    rankedScores: [],
    timings: { preprocessingMs: 1, inferenceMs: 6, decisionMs: 1, totalMs: 8 },
    comparisons: installedModels.map((modelId, i) => ({
      modelId,
      decision,
      reason: "accepted_target",
      inferenceMs: i + 1,
    })),
  };
}

// Use the real worker client, including its one-request rule and reply ID checks.
const workers: TestWorker[] = [];
class TestWorker extends EventTarget {
  readonly requests: CandidateInferenceWorkerInput[] = [];
  readonly terminate = vi.fn();

  constructor() {
    super();
    workers.push(this);
  }

  postMessage(message: CandidateInferenceWorkerInput) {
    this.requests.push(message);
    if (message.type === "stop") this.emit({ type: "stopped", protocolVersion });
  }

  emit(data: CandidateInferenceWorkerOutput) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  replay() {
    const message = this.requests.at(-1);
    if (message?.type !== "replay") throw new Error("Expected a replay");
    return message;
  }
}

async function start(review = new ReviewInference()) {
  const listener = vi.fn();
  const live = review.createInferenceClient(listener);
  await live.initialize(bundle);
  const worker = workers.at(-1)!;
  worker.emit({ type: "ready", protocolVersion, bundle, backend: "wasm", startupMs: 1 });
  expect(listener).toHaveBeenCalledOnce();
  listener.mockClear();
  const controller = new AbortController();
  return {
    review,
    live,
    worker,
    listener,
    controller,
    predict: () => review.predict(frames, controller.signal),
  };
}

beforeEach(() => vi.stubGlobal("Worker", TestWorker));
afterEach(() => {
  workers.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("guided test review", () => {
  it("uses the same worker, installed models and live plan without publishing review results", async () => {
    const { live, worker, listener, predict } = await start();
    live.classify(5, input);
    await expect(predict()).rejects.toThrow("review.worker.unavailable");
    worker.emit(result(5));
    expect(listener).toHaveBeenCalledWith(result(5));
    const pending = predict();
    await expect(predict()).rejects.toThrow("review.worker.unavailable");
    const replay = worker.replay();
    expect(replay.frames).toEqual(frames);
    expect(replay.preprocessing).toEqual(liveDesktopPlan);
    worker.emit(result(replay.requestId));
    await expect(pending).resolves.toEqual(
      installedModels.map((modelId, i) => ({
        modelId,
        label: "hello",
        score: 0.91,
        inferenceMs: i + 1,
      })),
    );
    expect(listener).toHaveBeenCalledOnce();
    expect(worker.requests.map((r) => r.type)).toEqual(["initialize", "classify", "replay"]);
    expect(loadSelectedModels).toHaveBeenCalledOnce();
    expect(workers).toHaveLength(1);
    live.close();
    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(predict()).rejects.toThrow();
  });

  it("keeps a retained worker after camera stop but detaches the live listener", async () => {
    const { live, review, worker, listener, predict } = await start();
    live.classify(9, input);
    review.retain();
    live.close();
    worker.emit(result(9));
    expect(worker.terminate).not.toHaveBeenCalled();
    const pending = predict();
    worker.emit(result(worker.replay().requestId));
    await expect(pending).resolves.toHaveLength(3);
    review.dispose();
    review.dispose();
    expect(listener).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(predict()).rejects.toThrow();
  });

  it("drains a cancelled review before sending the next live request on Continue", async () => {
    const { live, worker, listener, controller, predict } = await start();
    const pending = predict();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(predict()).rejects.toMatchObject({ name: "AbortError" });
    live.classify(2, input);
    worker.emit(result(worker.replay().requestId));
    expect(listener).not.toHaveBeenCalled();
    expect(worker.requests.at(-1)).toMatchObject({ type: "classify", requestId: 2, input });
    worker.emit(result(2));
    expect(listener).toHaveBeenCalledExactlyOnceWith(result(2));
    live.close();
  });

  it("isolates review failures and rejects incomplete or mismatched model output", async () => {
    const { live, worker, listener, predict } = await start();
    const invalid = predict();
    worker.emit({
      type: "failure",
      protocolVersion,
      code: "candidate.inference.input.invalid",
      fatal: false,
      requestId: worker.replay().requestId,
    });
    await expect(invalid).rejects.toThrow("review.worker.failed");
    const incomplete = predict();
    worker.emit({ ...result(worker.replay().requestId), comparisons: [] });
    await expect(incomplete).rejects.toThrow("replay.models.incomplete");
    const mismatch = predict();
    worker.emit({ ...result(worker.replay().requestId), bundle: { ...bundle, version: "2" } });
    await expect(mismatch).rejects.toThrow("replay.bundle.mismatch");
    expect(listener).not.toHaveBeenCalled();
    live.classify(4, input);
    worker.emit(result(4));
    expect(listener).toHaveBeenCalledExactlyOnceWith(result(4));
    live.close();
  });

  it("drops late results after discard and supports a fresh test", async () => {
    const { review, worker, listener, predict } = await start();
    const pending = predict();
    const { requestId } = worker.replay();
    review.dispose();
    await expect(pending).rejects.toThrow("review.worker.failed");
    const next = await start(review);
    const latest = next.predict();
    worker.emit(result(requestId));
    expect(listener).not.toHaveBeenCalled();
    expect(next.listener).not.toHaveBeenCalled();
    next.worker.emit(result(next.worker.replay().requestId));
    await expect(latest).resolves.toHaveLength(3);
    next.live.close();
  });

  it("bounds stalled review requests even after the camera stops", async () => {
    vi.useFakeTimers();
    const { live, review, worker, listener, predict } = await start();
    review.retain();
    live.close();
    const pending = predict();
    vi.advanceTimersByTime(overload.stalled_request_ms);
    await expect(pending).rejects.toThrow("review.worker.failed");
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
    await expect(predict()).rejects.toThrow();
  });

  it("releases a retained worker if the final live classification never answers", async () => {
    vi.useFakeTimers();
    const { live, review, worker, listener } = await start();
    live.classify(10, input);
    review.retain();
    live.close();
    vi.advanceTimersByTime(overload.stalled_request_ms);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
  });

  it("reports a lost worker once to a still-attached session and rejects pending review", async () => {
    const { live, worker, listener, predict } = await start();
    const pending = predict();
    worker.dispatchEvent(new Event("error"));
    await expect(pending).rejects.toThrow("review.worker.failed");
    live.close();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      type: "worker-transport-failure",
      code: "candidate.inference.transport.failed",
    });
  });
});
