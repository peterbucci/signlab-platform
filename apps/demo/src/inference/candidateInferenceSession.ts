import * as ort from "onnxruntime-web/wasm";

import decisionPolicy from "../../resources/popsign-constructed-calibration-policy-v1.json";
import featurePlan from "../../resources/hand-local-64-1.default.json";
import { isDesktopModel, verifyDesktopModel, type ModelId } from "../modelBundle/comparisonModels";
import {
  exactJson,
  scoreDesktop,
  scoreLive,
  type ScoredCandidateDecision,
} from "./candidateDecision";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceFailureCode,
  type CandidateInferenceWorkerInput,
  type CandidateInferenceWorkerOutput,
  type ClassifyCandidate,
  type InitializeCandidateInference,
  type ReplayCandidate,
} from "./candidateInferenceProtocol";
import { preprocessCandidate } from "./candidatePreprocessing";
import {
  desktopRejection,
  LIVE_DESKTOP_VERSION,
  liveDesktopPlan,
  preprocessDesktop,
  preprocessDesktopReplay,
} from "./desktopPreprocessing";

// Only the independent reference fixture uses a 64-step, six-class tensor.
type EngineId = ModelId | "reference";
const referenceContract = { steps: 64, width: 126, classes: 6 };
const desktopContract = { steps: 30, width: 126, classes: 5 };

function features(desktop: boolean, message: ClassifyCandidate | ReplayCandidate) {
  if (message.type === "replay") {
    if (!desktop) throw new Error("comparison.preprocessing.invalid");
    return preprocessDesktopReplay(message.frames, message.preprocessing, LIVE_DESKTOP_VERSION);
  }
  const { frames, sourceMirrorState, quality } = message.input;
  if (!desktop) return preprocessCandidate(frames, sourceMirrorState, quality, featurePlan).values;
  if (sourceMirrorState !== "not_mirrored") throw new Error("desktop.mirror.invalid");
  return desktopRejection(frames) ?? preprocessDesktop(frames, LIVE_DESKTOP_VERSION);
}

export interface CandidateInferenceEngine {
  run(values: Float32Array): Promise<unknown>;
  close(): Promise<void> | void;
}

type EngineFactory = (model: ArrayBuffer, id: EngineId) => Promise<CandidateInferenceEngine>;

export const CANDIDATE_BROWSER_RUNTIME = Object.freeze({
  backend: "wasm",
  wasmThreads: 1,
} as const);

export async function createCandidateInferenceEngine(
  modelBuffer: ArrayBuffer,
  id: EngineId = "reference",
): Promise<CandidateInferenceEngine> {
  const { steps, width, classes } = id === "reference" ? referenceContract : desktopContract;
  const outputName = "probabilities";
  ort.env.wasm.numThreads = CANDIDATE_BROWSER_RUNTIME.wasmThreads;
  ort.env.wasm.proxy = false;
  const session = await ort.InferenceSession.create(new Uint8Array(modelBuffer), {
    executionProviders: [CANDIDATE_BROWSER_RUNTIME.backend],
    executionMode: "sequential",
  });
  const input = session.inputMetadata.length === 1 ? session.inputMetadata[0] : undefined;
  const output = session.outputMetadata.length === 1 ? session.outputMetadata[0] : undefined;
  if (
    !input?.isTensor ||
    input.name !== "input" ||
    input.type !== "float32" ||
    input.shape.length !== 3 ||
    input.shape[0] !== 1 ||
    input.shape[1] !== steps ||
    input.shape[2] !== width ||
    !output?.isTensor ||
    output.name !== outputName ||
    output.type !== "float32" ||
    output.shape.length !== 2 ||
    output.shape[0] !== 1 ||
    output.shape[1] !== classes
  ) {
    await session.release();
    throw new Error("candidate.inference.model_contract.invalid");
  }
  return {
    async run(values) {
      if (values.length !== steps * width) {
        throw new Error("candidate.inference.tensor.invalid");
      }
      const results = await session.run({
        input: new ort.Tensor("float32", values, [1, steps, width]),
      });
      const output = results[outputName];
      if (
        output?.type !== "float32" ||
        output.dims.join() !== "1," + String(classes) ||
        !(output.data instanceof Float32Array) ||
        output.data.length !== classes
      ) {
        throw new Error("candidate.inference.output_contract.invalid");
      }
      return new Float32Array(output.data);
    },
    close: () => session.release(),
  };
}

function requireExactJson(buffer: ArrayBuffer, expected: unknown): void {
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer)) as unknown;
    if (!exactJson(value, expected)) throw new Error();
  } catch {
    throw new Error("candidate.inference.config.invalid");
  }
}

const safeId = (value: number) => Number.isSafeInteger(value) && value >= 0;
const elapsed = (start: number, end: number) => Math.max(0, end - start);

export class CandidateInferenceSession {
  private readonly engines = new Map<EngineId, CandidateInferenceEngine>();
  private bundle: { readonly id: string; readonly version: string } | null = null;
  private initializing = false;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly createEngine: EngineFactory,
    private readonly post: (message: CandidateInferenceWorkerOutput) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  async handle(message: CandidateInferenceWorkerInput): Promise<void> {
    if (message.protocolVersion !== CANDIDATE_INFERENCE_PROTOCOL_VERSION) {
      this.fail("candidate.inference.protocol.invalid", null, true);
    } else if (message.type === "initialize") await this.initialize(message);
    else if (message.type === "classify" || message.type === "replay") await this.classify(message);
    else if (message.type === "stop") await this.stop();
    else this.fail("candidate.inference.protocol.invalid", null, true);
  }

  private async initialize(message: InitializeCandidateInference): Promise<void> {
    if (
      this.stopped ||
      this.initializing ||
      this.engines.size !== 0 ||
      message.bundle.id.length === 0 ||
      message.bundle.version.length === 0
    ) {
      this.fail("candidate.inference.protocol.invalid", null, true);
      return;
    }
    this.initializing = true;
    const started = this.now();
    try {
      const primary = message.modelId;
      if (primary === undefined) {
        if (!message.featurePlanBuffer || !message.decisionPolicyBuffer) throw new Error();
        requireExactJson(message.featurePlanBuffer, featurePlan);
        requireExactJson(message.decisionPolicyBuffer, decisionPolicy);
      } else if (
        !isDesktopModel(primary) ||
        message.bundle.id !== primary ||
        message.bundle.version !== "1" ||
        message.featurePlanBuffer ||
        message.decisionPolicyBuffer
      ) {
        throw new Error();
      }
      const models = [
        { modelId: primary ?? ("reference" as const), modelBuffer: message.modelBuffer },
        ...(message.peers ?? []),
      ];
      for (const [index, { modelId, modelBuffer }] of models.entries()) {
        if (this.engines.has(modelId) || (index > 0 && primary === undefined)) throw new Error();
        if (modelId !== "reference" || index > 0) {
          if (!isDesktopModel(modelId)) throw new Error();
          await verifyDesktopModel(modelId, modelBuffer, liveDesktopPlan.format);
        }
        if (this.stopped) return;
        const engine = await this.createEngine(modelBuffer, modelId);
        if (this.stopped) {
          await engine.close();
          return;
        }
        this.engines.set(modelId, engine);
      }
      this.bundle = Object.freeze({ ...message.bundle });
      this.post({
        type: "ready",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        bundle: this.bundle,
        backend: CANDIDATE_BROWSER_RUNTIME.backend,
        startupMs: elapsed(started, this.now()),
      });
    } catch {
      await this.releaseEngines();
      if (!this.stopped) this.fail("candidate.inference.initialization.failed", null, true);
    } finally {
      this.initializing = false;
    }
  }

  private async classify(message: ClassifyCandidate | ReplayCandidate): Promise<void> {
    if (!safeId(message.requestId) || this.engines.size === 0 || !this.bundle || this.stopped) {
      this.fail("candidate.inference.protocol.invalid", message.requestId, true);
      return;
    }
    if (this.busy) {
      this.fail("candidate.inference.protocol.invalid", message.requestId, false);
      return;
    }
    this.busy = true;
    const started = this.now();
    try {
      // All original classifiers share the same one-hand transform. Compute
      // the tensor once, then feed identical values to each selected engine.
      const desktop = !this.engines.has("reference");
      let tensor;
      try {
        tensor = features(desktop, message);
      } catch {
        this.fail("candidate.inference.input.invalid", message.requestId, false);
        return;
      }
      const preprocessed = this.now();
      const preprocessingMs = elapsed(started, preprocessed);
      const comparisons = [];
      let scored: ScoredCandidateDecision | undefined;
      let inferenceMs = 0,
        decisionMs = 0;
      let cursor = preprocessed;
      for (const [modelId, engine] of this.engines) {
        let probabilities: unknown;
        try {
          if (typeof tensor !== "string") probabilities = await engine.run(tensor);
        } catch (error) {
          if (!this.stopped)
            this.fail(
              error instanceof Error &&
                error.message === "candidate.inference.output_contract.invalid"
                ? "candidate.inference.output.invalid"
                : "candidate.inference.runtime.failed",
              message.requestId,
              false,
            );
          return;
        }
        if (this.stopped) return;
        const inferred = this.now();
        const result: ScoredCandidateDecision | null =
          typeof tensor === "string"
            ? { decision: { kind: "abstain" }, reason: tensor, rankedScores: [] }
            : desktop
              ? scoreDesktop(probabilities)
              : scoreLive(probabilities, 6);
        if (!result) {
          this.fail("candidate.inference.output.invalid", message.requestId, false);
          return;
        }
        scored ??= result;
        const durationMs = elapsed(cursor, inferred);
        if (this.engines.size > 1 && modelId !== "reference")
          comparisons.push({
            modelId,
            decision: result.decision,
            reason: result.reason,
            ...(message.type === "replay" && { inferenceMs: durationMs }),
          });
        inferenceMs += durationMs;
        cursor = this.now();
        decisionMs += elapsed(inferred, cursor);
      }
      if (!scored || this.stopped) return;
      this.post({
        type: "result",
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        requestId: message.requestId,
        ...scored,
        ...(comparisons.length && { comparisons }),
        bundle: this.bundle,
        backend: CANDIDATE_BROWSER_RUNTIME.backend,
        timings: {
          preprocessingMs,
          inferenceMs,
          decisionMs,
          totalMs: elapsed(started, cursor),
        },
      });
    } finally {
      this.busy = false;
    }
  }

  private async releaseEngines() {
    const engines = [...this.engines.values()];
    this.engines.clear();
    await Promise.allSettled(engines.map(async (engine) => engine.close()));
  }

  private async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await this.releaseEngines();
    this.post({
      type: "stopped",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    });
  }

  private fail(
    code: CandidateInferenceFailureCode,
    requestId: number | null,
    fatal: boolean,
  ): void {
    this.post({
      type: "failure",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      code,
      requestId: safeId(requestId ?? -1) ? requestId : null,
      fatal,
    });
  }
}
