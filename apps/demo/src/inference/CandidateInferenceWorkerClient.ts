import { loadSelectedModels, type InferenceBundle } from "../modelBundle/comparisonModels";
import { loadExperimentalModel } from "../modelBundle/experimental";
import {
  CANDIDATE_INFERENCE_PROTOCOL_VERSION,
  type CandidateInferenceInput,
  type CandidateInferenceWorkerInput,
  type CandidateInferenceWorkerOutput,
  type ClassifyCandidate,
  type ReplayCandidate,
} from "./candidateInferenceProtocol";

export interface CandidateInferenceWorkerPort {
  post(message: CandidateInferenceWorkerInput, transfer?: readonly Transferable[]): void;
  onMessage(listener: (message: CandidateInferenceWorkerOutput) => void): () => void;
  onError(listener: () => void): () => void;
  terminate(): void;
}

export type CandidateInferenceClientEvent =
  | CandidateInferenceWorkerOutput
  | {
      readonly type: "worker-transport-failure";
      readonly code: "candidate.inference.transport.failed";
    };

class BrowserCandidateInferenceWorkerPort implements CandidateInferenceWorkerPort {
  private readonly worker = new Worker(new URL("./candidateInference.worker.ts", import.meta.url), {
    name: "signlab-candidate-inference",
    type: "module",
  });

  post(message: CandidateInferenceWorkerInput, transfer: readonly Transferable[] = []): void {
    this.worker.postMessage(message, [...transfer]);
  }

  onMessage(listener: (message: CandidateInferenceWorkerOutput) => void): () => void {
    const handler = (event: MessageEvent<CandidateInferenceWorkerOutput>) => listener(event.data);
    this.worker.addEventListener("message", handler);
    return () => this.worker.removeEventListener("message", handler);
  }

  onError(listener: () => void): () => void {
    this.worker.addEventListener("error", listener);
    return () => this.worker.removeEventListener("error", listener);
  }

  terminate(): void {
    this.worker.terminate();
  }
}

export function createCandidateInferenceWorkerClient(
  onEvent: (event: CandidateInferenceClientEvent) => void,
): CandidateInferenceWorkerClient {
  return new CandidateInferenceWorkerClient(new BrowserCandidateInferenceWorkerPort(), onEvent);
}

export class CandidateInferenceWorkerClient {
  private readonly setup = new AbortController();
  private initialized = false;
  private experimental = false;
  private ready = false;
  private closed = false;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private inFlightRequestId: number | null = null;
  private readonly removeMessageListener: () => void;
  private readonly removeErrorListener: () => void;

  constructor(
    private readonly port: CandidateInferenceWorkerPort,
    private readonly onEvent: (event: CandidateInferenceClientEvent) => void,
  ) {
    this.removeMessageListener = port.onMessage((message) => this.handle(message));
    this.removeErrorListener = port.onError(() => this.failTransport());
  }

  async initialize(bundle: InferenceBundle): Promise<void> {
    if (this.initialized || this.closed || this.closeTimer !== undefined)
      throw new Error("candidate.inference.client.closed");
    this.initialized = true;
    try {
      const header = {
        type: "initialize" as const,
        protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
        bundle: { id: bundle.id, version: bundle.version },
      };
      if ("selection" in bundle) {
        this.experimental = bundle.selection.experimental === true;
        const [models, experimentalBuffer] = await Promise.all([
          loadSelectedModels(bundle, this.setup.signal),
          this.experimental ? loadExperimentalModel(this.setup.signal) : undefined,
        ]);
        if (this.closed || this.closeTimer !== undefined) return;
        const [primary, ...peers] = models;
        if (!primary) throw new Error("candidate.inference.model.missing");
        const transfer = models.map((model) => model.modelBuffer);
        if (experimentalBuffer) transfer.push(experimentalBuffer);
        this.port.post(
          { ...header, ...primary, peers, ...(experimentalBuffer && { experimentalBuffer }) },
          transfer,
        );
        return;
      }
      // Standalone reference fixtures carry their own transforms. The desktop
      // pipeline embeds its pinned plan and never fetches candidate assets.
      const [modelBuffer, featurePlanBuffer, decisionPolicyBuffer] = await Promise.all([
        bundle.bytesByRole.model.arrayBuffer(),
        bundle.bytesByRole.feature_plan.arrayBuffer(),
        bundle.bytesByRole.decision_policy.arrayBuffer(),
      ]);
      if (this.closed || this.closeTimer !== undefined) return;
      this.port.post({ ...header, modelBuffer, featurePlanBuffer, decisionPolicyBuffer }, [
        modelBuffer,
        featurePlanBuffer,
        decisionPolicyBuffer,
      ]);
    } catch {
      if (!this.setup.signal.aborted) this.failTransport();
    }
  }

  classify(requestId: number, input: CandidateInferenceInput): void {
    this.submit({
      type: "classify",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      requestId,
      input,
    });
  }

  replay(requestId: number, frames: ReplayCandidate["frames"], preprocessing: unknown): void {
    this.submit({
      type: "replay",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      requestId,
      frames,
      preprocessing,
    });
  }

  private submit(message: ClassifyCandidate | ReplayCandidate): void {
    if (!this.ready || this.closed) throw new Error("candidate.inference.client.not_ready");
    if (this.inFlightRequestId !== null) throw new Error("candidate.inference.client.busy");
    this.inFlightRequestId = message.requestId;
    try {
      this.port.post(message);
    } catch {
      this.failTransport();
    }
  }

  close(): void {
    if (this.closed || this.closeTimer !== undefined) return;
    this.setup.abort();
    this.ready = false;
    // A stalled WASM startup can prevent the worker from acknowledging stop.
    this.closeTimer = setTimeout(() => this.finalize(), 2_000);
    try {
      this.port.post({ type: "stop", protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION });
    } catch {
      this.failTransport();
    }
  }

  private handle(message: CandidateInferenceWorkerOutput): void {
    if (this.closeTimer !== undefined && message.type !== "stopped") return;
    if (message.protocolVersion !== CANDIDATE_INFERENCE_PROTOCOL_VERSION) {
      this.failTransport();
      return;
    }
    if (message.type === "ready") this.ready = true;
    else if (message.type === "result" || (message.type === "failure" && !message.fatal)) {
      if (message.requestId !== this.inFlightRequestId) return this.failTransport();
      if (message.type === "result" && this.experimental !== !!message.experimental)
        return this.failTransport();
      this.inFlightRequestId = null;
    }
    if ((message.type === "failure" && message.fatal) || message.type === "stopped")
      this.finalize();
    this.onEvent(message);
  }

  private failTransport(): void {
    if (this.closed) return;
    this.finalize();
    this.onEvent({
      type: "worker-transport-failure",
      code: "candidate.inference.transport.failed",
    });
  }

  private finalize(): void {
    if (this.closed) return;
    this.closed = true;
    this.setup.abort();
    if (this.closeTimer !== undefined) clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    this.ready = false;
    this.inFlightRequestId = null;
    this.removeMessageListener();
    this.removeErrorListener();
    this.port.terminate();
  }
}
