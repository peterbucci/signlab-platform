import { installedModels, isDesktopModel } from "../modelBundle/comparisonModels";
import { experimentalAvailable } from "../modelBundle/experimental";
import type {
  CandidateInferenceWorkerInput,
  CandidateInferenceWorkerOutput,
} from "./candidateInferenceProtocol";
import {
  CandidateInferenceSession,
  createCandidateInferenceEngine,
} from "./candidateInferenceSession";

interface CandidateInferenceWorkerScope {
  onmessage: ((event: MessageEvent<CandidateInferenceWorkerInput>) => void) | null;
  postMessage(message: CandidateInferenceWorkerOutput): void;
  close(): void;
}

const workerScope = self as unknown as CandidateInferenceWorkerScope;
const session = new CandidateInferenceSession(
  async (bytes, id) => {
    if (
      id === "experimental"
        ? !experimentalAvailable
        : !isDesktopModel(id) || !installedModels.includes(id)
    )
      throw new Error("desktop.model.unavailable");
    return createCandidateInferenceEngine(bytes, id);
  },
  (message) => {
    workerScope.postMessage(message);
  },
);

workerScope.onmessage = (event) => {
  const stopAfterHandling = event.data.type === "stop";
  void session.handle(event.data).finally(() => {
    if (stopAfterHandling) workerScope.close();
  });
};
