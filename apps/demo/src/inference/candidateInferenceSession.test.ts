/// <reference types="node" />
// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

import correctedPlan from "../../../../packages/contracts/desktop/desktop-pos-vel-30-v2.json";
import decisionPolicy from "../../resources/popsign-constructed-calibration-policy-v1.json";
import featurePlan from "../../resources/hand-local-64-1.default.json";
import fixture from "../../fixtures/candidate-runtime-goldens-v1.json";
import * as originals from "../modelBundle/comparisonModels";
import * as trial from "../modelBundle/experimental";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceFailure,
  type CandidateInferenceInput,
  type CandidateInferenceResult,
  type CandidateInferenceWorkerInput,
  type CandidateInferenceWorkerOutput,
  type InitializeCandidateInference,
} from "./candidateInferenceProtocol";
import {
  CANDIDATE_BROWSER_RUNTIME,
  CandidateInferenceSession,
  createCandidateInferenceEngine,
  type CandidateInferenceEngine,
} from "./candidateInferenceSession";
import type { CandidateFrame } from "./candidatePreprocessing";
import { liveDesktopPlan, preprocessDesktop } from "./desktopPreprocessing";
import { createRuntimeProbe } from "./runtimeProbe";

const bundle = { id: "candidate-fixture", version: "1" } as const;
const source = fixture.preprocessingCases.find(({ id }) => id === "gap_unmirrored");
const runtime = fixture.onnx.cases.find(
  ({ preprocessingCaseId }) => preprocessingCaseId === "gap_unmirrored",
);
if (source === undefined || runtime === undefined) throw new Error("missing candidate golden");

const input = {
  frames: source.frames,
  sourceMirrorState: source.sourceMirrorState,
  quality: source.quality,
} as unknown as CandidateInferenceInput;

const encode = (value: unknown): ArrayBuffer =>
  new TextEncoder().encode(JSON.stringify(value)).buffer;
const initialize = (
  modelBuffer = new Uint8Array([1, 2, 3]).buffer,
): InitializeCandidateInference => ({
  type: "initialize",
  protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  bundle,
  modelBuffer,
  featurePlanBuffer: encode(featurePlan),
  decisionPolicyBuffer: encode(Object.fromEntries(Object.entries(decisionPolicy).reverse())),
});
const classify = (requestId: number, candidateInput = input) => ({
  type: "classify" as const,
  protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  requestId,
  input: candidateInput,
});
const expectedTensorQ = () => {
  const expected = source.expected as unknown as {
    readonly nonPaddingFrameCount: number;
    readonly valuesQ: readonly (readonly number[])[];
  };
  return expected.valuesQ.flat().concat(Array((64 - expected.nonPaddingFrameCount) * 126).fill(0));
};

describe("single-hand experimental comparison", () => {
  afterEach(() => vi.restoreAllMocks());

  const frames = Array.from({ length: 12 }, (_, index): CandidateFrame => {
    const sample = input.frames[(index % 2) * 2]!;
    return {
      ...sample,
      relativeTimestampUs: index * 33_333,
      hands: [sample.hands[0], input.frames[1]!.hands[1]],
    };
  });
  const replay = {
    type: "replay",
    protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    requestId: 2,
    preprocessing: liveDesktopPlan,
    frames: frames.map((frame, seq) => ({
      seq,
      timeUs: frame.relativeTimestampUs,
      xyz: frame.hands[0].imageLandmarks!.flatMap(({ x, y, z }) => [x, y, z]),
    })),
  } as const;
  const setup = {
    type: "initialize",
    protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    bundle: { id: "desktop-dense", version: "1" },
    modelId: "desktop-dense",
    modelBuffer: new ArrayBuffer(1),
    experimentalBuffer: new ArrayBuffer(2),
  } as const;
  const stop = { type: "stop", protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION } as const;

  function harness() {
    vi.spyOn(originals, "verifyDesktopModel").mockResolvedValue(undefined);
    const verify = vi.spyOn(trial, "verifyExperimentalModel").mockResolvedValue(undefined);
    const engine = (outputs: number[]) => ({
      run: vi.fn<(values: Float32Array) => Promise<number[]>>().mockResolvedValue(outputs),
      close: vi.fn(),
    });
    const primary = engine([1, 0, 0, 0, 0]);
    const peer = engine([0, 1, 0, 0, 0]);
    const candidate = engine([0, 0, 0, 0.5, 0.5]);
    const results: CandidateInferenceWorkerOutput[] = [];
    const session = new CandidateInferenceSession(
      (_, id) =>
        Promise.resolve(id === "experimental" ? candidate : id === "desktop-tcn" ? peer : primary),
      (event) => results.push(event),
    );
    return { primary, candidate, peer, results, session, verify };
  }

  it("runs each transform from the same live and replay observations and keeps v1 primary", async () => {
    const { primary, candidate, peer, results, session, verify } = harness();
    await session.handle({
      ...setup,
      peers: [{ modelId: "desktop-tcn", modelBuffer: new ArrayBuffer(1) }],
    });
    expect(verify).toHaveBeenCalledExactlyOnceWith(setup.experimentalBuffer);
    await session.handle(classify(1, { ...input, frames }));
    await session.handle(replay);
    const v1 = preprocessDesktop(frames, "v1");
    const v2 = preprocessDesktop(frames, "v2");
    expect(v1).not.toEqual(v2);
    for (const i of [0, 1]) {
      expect(primary.run.mock.calls[i]?.[0]).toEqual(v1);
      expect(peer.run.mock.calls[i]?.[0]).toBe(primary.run.mock.calls[i]?.[0]);
      expect(candidate.run.mock.calls[i]?.[0]).toEqual(v2);
      const reply = results[i + 1];
      expect(reply).toMatchObject({
        type: "result",
        decision: { label: "hello" },
        comparisons: [{ modelId: "desktop-dense" }, { modelId: "desktop-tcn" }],
        experimental: { decision: { label: "thank_you", confidence: 0.5 } },
      });
      if (reply?.type !== "result") throw new Error();
      expect(reply.experimental?.rankedScores).toHaveLength(5);
    }
    await session.handle(stop);
    await session.handle(stop);
    for (const owner of [primary, peer, candidate]) expect(owner.close).toHaveBeenCalledOnce();
  });

  it("rejects a same-shape replay plan swap and abstains on two hands for both models", async () => {
    const { primary, candidate, results, session } = harness();
    await session.handle(setup);
    await session.handle({ ...replay, preprocessing: correctedPlan });
    expect(results.at(-1)).toMatchObject({
      type: "failure",
      code: "candidate.inference.input.invalid",
    });
    await session.handle(classify(3));
    expect(results.at(-1)).toMatchObject({
      type: "result",
      reason: "multiple_hands",
      experimental: { reason: "multiple_hands" },
    });
    expect(results.at(-1)).not.toHaveProperty("comparisons");
    expect(primary.run).not.toHaveBeenCalled();
    expect(candidate.run).not.toHaveBeenCalled();
    await session.handle(stop);
  });

  it("closes original engines on verification failure without publishing a fallback result", async () => {
    const { primary, candidate, results, session, verify } = harness();
    verify.mockRejectedValueOnce(new Error("private details"));
    await session.handle(setup);
    expect(results).toMatchObject([
      { type: "failure", code: "candidate.inference.initialization.failed", fatal: true },
    ]);
    expect(primary.close).toHaveBeenCalledOnce();
    expect(candidate.close).not.toHaveBeenCalled();
  });

  it("rejects trial bytes on a standalone reference fixture", async () => {
    const { results, session, verify } = harness();
    await session.handle({ ...initialize(), experimentalBuffer: setup.experimentalBuffer });
    expect(results).toMatchObject([{ type: "failure", fatal: true }]);
    expect(verify).not.toHaveBeenCalled();
  });

  it("never publishes partial results if the trial returns invalid probabilities", async () => {
    const { candidate, results, session } = harness();
    candidate.run.mockResolvedValueOnce([1, 0, 0, 0, 1]);
    await session.handle(setup);
    await session.handle(replay);
    expect(results).toMatchObject([
      { type: "ready" },
      { type: "failure", code: "candidate.inference.output.invalid" },
    ]);
    await session.handle(stop);
  });
});

describe("candidate inference session", () => {
  it("pins the browser release to one WASM thread", () => {
    expect(CANDIDATE_BROWSER_RUNTIME).toEqual({ backend: "wasm", wasmThreads: 1 });
  });

  it("reports an unknown message as a typed protocol failure", async () => {
    const messages: CandidateInferenceWorkerOutput[] = [];
    const session = new CandidateInferenceSession(vi.fn(), (message) => messages.push(message));

    await session.handle({
      type: "unknown",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    } as unknown as CandidateInferenceWorkerInput);

    expect(messages).toEqual([
      {
        type: "failure",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        code: "candidate.inference.protocol.invalid",
        requestId: null,
        fatal: true,
      },
    ]);
  });

  it("initializes exact configs, reuses one engine, scores golden inputs, and stops cleanly", async () => {
    const messages: CandidateInferenceWorkerOutput[] = [];
    const close = vi.fn();
    const tensors: Float32Array[] = [];
    const createEngine = vi.fn(async (modelBuffer: ArrayBuffer) => {
      const engine = await createCandidateInferenceEngine(modelBuffer);
      return {
        run: async (values: Float32Array) => {
          tensors.push(values);
          return engine.run(values);
        },
        close: async () => {
          close();
          await engine.close();
        },
      };
    });
    let clock = 0;
    const session = new CandidateInferenceSession(
      createEngine,
      (message) => messages.push(message),
      () => ++clock,
    );

    const model = Uint8Array.from(createRuntimeProbe()).buffer;
    await session.handle(initialize(model));
    await session.handle(classify(7));
    await session.handle(classify(8));
    await session.handle({
      type: "stop",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    });

    expect(messages[0]).toEqual({
      type: "ready",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      bundle,
      backend: "wasm",
      startupMs: 1,
    });
    const results = messages.filter(
      (message): message is CandidateInferenceResult => message.type === "result",
    );
    expect(results).toHaveLength(2);
    expect(results.map(({ requestId }) => requestId)).toEqual([7, 8]);
    expect(results[0]).toMatchObject({
      decision: { kind: "abstain" },
      reason: "below_threshold",
      bundle,
      backend: "wasm",
      timings: { preprocessingMs: 1, inferenceMs: 1, decisionMs: 1, totalMs: 3 },
    });
    expect(results[0]!.rankedScores[0]?.confidence).toBeCloseTo(runtime.probabilities[0]!, 6);
    expect(results[0]!.rankedScores.map(({ label }) => label)).toEqual([
      "hello",
      "yes",
      "please",
      "thank_you",
      "no",
      "other",
    ]);
    expect(Array.from(tensors[0]!, (value) => Math.round(value * 1_000_000))).toEqual(
      expectedTensorQ(),
    );
    expect(createEngine).toHaveBeenCalledTimes(1);
    expect(tensors).toHaveLength(2);
    expect(close).toHaveBeenCalledTimes(1);
    expect(messages.at(-1)).toEqual({
      type: "stopped",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    });
  });

  it("rejects retired model IDs, unexpected contracts and corrupt desktop bytes before creating an engine", async () => {
    for (const [modelId, id] of [
      ["attention-gru", "attention-gru"],
      ["tcn", "tcn"],
      ["desktop-tcn", "desktop-dense"],
      ["desktop-dense", "desktop-dense"],
      ["desktop-tcn", "desktop-tcn"],
      ["desktop-lstm", "desktop-lstm"],
    ] as const) {
      const messages: CandidateInferenceWorkerOutput[] = [];
      const make = vi.fn();
      const session = new CandidateInferenceSession(make, (msg) => messages.push(msg));
      await session.handle({
        type: "initialize",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        bundle: { id, version: "1" },
        modelId,
        modelBuffer: new ArrayBuffer(1),
      } as InitializeCandidateInference);
      expect(make).not.toHaveBeenCalled();
      expect(messages).toMatchObject([
        { type: "failure", fatal: true, code: "candidate.inference.initialization.failed" },
      ]);
    }
  });

  it("keeps reference fixtures isolated and releases partial setup when peers are supplied", async () => {
    for (const modelId of ["desktop-dense", "attention-gru", "tcn", "unsupported"] as const) {
      const messages: CandidateInferenceWorkerOutput[] = [];
      const close = vi.fn();
      const make = vi.fn(() => Promise.resolve({ run: vi.fn(), close }));
      const session = new CandidateInferenceSession(make, (msg) => messages.push(msg));
      await session.handle({
        ...initialize(),
        peers: [{ modelId, modelBuffer: new ArrayBuffer(1) }],
      } as InitializeCandidateInference);
      expect(make).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(messages).toMatchObject([
        { type: "failure", fatal: true, code: "candidate.inference.initialization.failed" },
      ]);
    }
  });

  it("rejects changed configs before engine creation and sanitizes engine startup failures", async () => {
    for (const key of ["featurePlanBuffer", "decisionPolicyBuffer"] as const) {
      const messages: CandidateInferenceWorkerOutput[] = [];
      const engine: CandidateInferenceEngine = { run: vi.fn(), close: vi.fn() };
      const createEngine = vi.fn(() => Promise.resolve(engine));
      const session = new CandidateInferenceSession(createEngine, (message) =>
        messages.push(message),
      );

      await session.handle({ ...initialize(), [key]: encode({ changed: true }) });

      expect(createEngine).not.toHaveBeenCalled();
      expect(messages).toEqual([
        {
          type: "failure",
          protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
          code: "candidate.inference.initialization.failed",
          requestId: null,
          fatal: true,
        },
      ]);
    }

    const messages: CandidateInferenceWorkerOutput[] = [];
    const session = new CandidateInferenceSession(
      () => Promise.reject(new Error("secret model loader details")),
      (message) => messages.push(message),
    );
    await session.handle(initialize());
    expect(messages).toEqual([
      {
        type: "failure",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        code: "candidate.inference.initialization.failed",
        requestId: null,
        fatal: true,
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain("secret");
  });

  it("reports sanitized input, runtime, and output failures", async () => {
    const cases: readonly {
      readonly requestId: number;
      readonly candidateInput: CandidateInferenceInput;
      readonly run: (values: Float32Array) => Promise<unknown>;
      readonly code: CandidateInferenceFailure["code"];
    }[] = [
      {
        requestId: 11,
        candidateInput: { ...input, frames: [] },
        run: () => Promise.resolve(new Float32Array(runtime.probabilities)),
        code: "candidate.inference.input.invalid",
      },
      {
        requestId: 12,
        candidateInput: input,
        run: () => Promise.reject(new Error("secret filesystem path and runtime details")),
        code: "candidate.inference.runtime.failed",
      },
      {
        requestId: 13,
        candidateInput: input,
        run: () => Promise.resolve(new Float32Array([0.2, 0.2, 0.2, 0.2, 0.2, 0.2])),
        code: "candidate.inference.output.invalid",
      },
    ];

    for (const failureCase of cases) {
      const messages: CandidateInferenceWorkerOutput[] = [];
      const session = new CandidateInferenceSession(
        () => Promise.resolve({ run: failureCase.run, close: vi.fn() }),
        (message) => messages.push(message),
      );
      await session.handle(initialize());
      messages.length = 0;

      await session.handle(classify(failureCase.requestId, failureCase.candidateInput));

      expect(messages).toEqual([
        {
          type: "failure",
          protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
          code: failureCase.code,
          requestId: failureCase.requestId,
          fatal: false,
        },
      ]);
      expect(JSON.stringify(messages)).not.toContain("secret");
    }
  });

  it("defensively rejects an overlapping classification without interrupting the first", async () => {
    const messages: CandidateInferenceWorkerOutput[] = [];
    let resolveRun: ((probabilities: Float32Array) => void) | undefined;
    const pending = new Promise<Float32Array>((resolve) => {
      resolveRun = resolve;
    });
    const session = new CandidateInferenceSession(
      () => Promise.resolve({ run: () => pending, close: vi.fn() }),
      (message) => messages.push(message),
    );
    await session.handle(initialize());

    const first = session.handle(classify(21));
    await session.handle(classify(22));
    expect(messages.at(-1)).toMatchObject({
      type: "failure",
      code: "candidate.inference.protocol.invalid",
      requestId: 22,
      fatal: false,
    });

    resolveRun?.(new Float32Array(runtime.probabilities));
    await first;
    expect(messages.at(-1)).toMatchObject({ type: "result", requestId: 21 });
  });
});
