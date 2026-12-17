import {
  installedModels,
  type ModelId,
  type ModelSelection,
} from "../modelBundle/comparisonModels";
import { createCandidateInferenceWorkerClient } from "./CandidateInferenceWorkerClient";
import { exactJson, type CandidateLabel } from "./candidateDecision";
import type {
  CandidateInferenceReady,
  CandidateInferenceResult,
} from "./candidateInferenceProtocol";
import { liveDesktopPlan, type ReplayFrame } from "./desktopPreprocessing";

export interface ReplayPrediction {
  readonly modelId: ModelId;
  readonly label: Exclude<CandidateLabel, "other">;
  readonly score: number;
  readonly inferenceMs: number;
}

export interface ReplayInference {
  predict(
    frames: readonly ReplayFrame[],
    preprocessing: unknown,
  ): Promise<readonly ReplayPrediction[]>;
  dispose(): void;
}

type Reply = CandidateInferenceReady | CandidateInferenceResult;

export function replayPredictions(reply: CandidateInferenceResult): ReplayPrediction[] {
  if (reply.bundle.id !== installedModels[0] || reply.bundle.version !== "1")
    throw new Error("replay.bundle.mismatch");
  const rows = reply.comparisons ?? [
    {
      modelId: reply.bundle.id,
      decision: reply.decision,
      inferenceMs: reply.timings.inferenceMs,
    },
  ];
  if (rows.length !== installedModels.length) throw new Error("replay.models.incomplete");
  return installedModels.map((modelId, index) => {
    const row = rows[index];
    if (
      row?.modelId !== modelId ||
      row.decision.kind !== "target" ||
      row.inferenceMs === undefined ||
      !Number.isFinite(row.inferenceMs) ||
      row.inferenceMs < 0
    )
      throw new Error("replay.result.invalid");
    return {
      modelId,
      label: row.decision.label,
      score: row.decision.confidence,
      inferenceMs: row.inferenceMs,
    };
  });
}

// Finish all loopback reads and worker initialization before opening a private file.
// One worker owns all engines. Each clip has a single outstanding request.
export async function prepareReplayInference(signal: AbortSignal): Promise<ReplayInference> {
  const primary = installedModels[0];
  if (!primary) throw new Error("replay.models.missing");
  const worker = await prepareReplayWorker(signal, { primary, compare: true });
  return {
    dispose: worker.dispose,
    async predict(frames, preprocessing) {
      return replayPredictions(await worker.predict(frames, preprocessing));
    },
  };
}

// The private parity runner needs every probability. Keep those responses out of
// the historical guided report and use the same worker lifetime in both paths.
export async function prepareReplayWorker(signal: AbortSignal, selection: ModelSelection) {
  signal.throwIfAborted();
  const { primary } = selection;
  let nextId = 0;
  let closed = false;
  let pending: ((reply: Reply | null) => void) | undefined;
  const worker = createCandidateInferenceWorkerClient((event) => {
    if (
      (event.type === "ready" || event.type === "result") &&
      event.bundle.id === primary &&
      event.bundle.version === "1"
    )
      pending?.(event);
    else dispose();
  });

  function dispose() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", dispose);
    pending?.(null);
    worker.close();
  }

  function request(send: () => Promise<void> | void) {
    return new Promise<Reply>((resolve, reject) => {
      if (closed || pending) throw new Error("replay.worker.unavailable");
      const timer = setTimeout(dispose, 30_000);
      pending = (reply) => {
        clearTimeout(timer);
        pending = undefined;
        if (reply) resolve(reply);
        else reject(new Error("replay.worker.stopped"));
      };
      try {
        send()?.catch(dispose);
      } catch {
        dispose();
      }
    });
  }

  signal.addEventListener("abort", dispose);
  const ready = await request(() => worker.initialize({ id: primary, version: "1", selection }));
  if (closed || ready.type !== "ready") {
    dispose();
    throw new Error("replay.worker.unavailable");
  }
  return {
    dispose,
    async predict(frames: readonly ReplayFrame[], preprocessing: unknown) {
      if (!exactJson(preprocessing, liveDesktopPlan))
        throw new Error("comparison.preprocessing.invalid");
      const observations = frames.map(({ seq, timeUs, xyz }) => ({ seq, timeUs, xyz }));
      const result = await request(() => worker.replay(nextId++, observations, preprocessing));
      if (closed || result.type !== "result") throw new Error("replay.result.unavailable");
      return result;
    },
  };
}
