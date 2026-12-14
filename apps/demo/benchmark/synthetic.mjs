import { distribution } from "../src/performance/measurements.ts";
import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../src/inference/candidateInferenceProtocol.ts";
import { absentBodyAnchors, absentHandSlots } from "../src/landmarks/protocol.ts";
import { check } from "../browser/checks.mjs";

// Original Python detector, preprocessing and weights on a 300 ms horizontal
// sweep, with a slower 20 FPS source. The detector must preserve rows 13-22.
export const expected = {
  "desktop-dense": { name: "Dense + Attention #459", label: "No", score: 0.46325 },
  "desktop-tcn": { name: "TCN #439", label: "No", score: 0.6999177 },
  "desktop-lstm": { name: "LSTM #417", label: "Hello", score: 0.9045241 },
};

export const sweep = Array.from({ length: 23 }, (_, i) => {
  const t = Math.max(0, Math.min(i - 10, 6)) / 20;
  const points = Array.from({ length: 21 }, (_, j) => ({
    x: Math.fround(0.3 + (j % 5) * 0.02 + 0.5 * t),
    y: Math.fround(0.42 - Math.floor(j / 5) * 0.03),
    z: Math.fround(-j * 0.002),
    presence: null,
    visibility: null,
  }));
  const hands = absentHandSlots();
  hands[0] = {
    ...hands[0],
    present: true,
    detectorIndex: 0,
    trackingId: "hand_0",
    handedness: "left",
    handednessConfidence: 0.98,
    imageLandmarks: points,
    worldLandmarks: points,
  };
  return hands;
});

export function syntheticInput() {
  const frames = sweep.slice(13).map((hands, index) => ({
    valid: true,
    hands,
    bodyAnchors: absentBodyAnchors(),
    relativeTimestampUs: index * 50000,
  }));
  return {
    frames,
    sourceMirrorState: "not_mirrored",
    quality: { timestampDiscontinuityCount: 0, gaps: [] },
  };
}

// Sent to an isolated browser page after the camera measurements have finished.
// Match the reference worker's own timer, excluding transport and DOM updates.
async function classify({ workerUrl, modelId, protocolVersion, input, expected, warmups, count }) {
  const modelBuffer = await (await fetch("/comparison/" + modelId + ".onnx")).arrayBuffer();
  const worker = new Worker(workerUrl, { type: "module" });
  function exchange(request, transfer = []) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(reject, 30000);
      worker.onerror = () => {
        clearTimeout(timeout);
        reject();
      };
      worker.onmessage = ({ data }) => {
        clearTimeout(timeout);
        if (
          data.protocolVersion !== protocolVersion ||
          data.requestId !== request.requestId ||
          data.backend !== "wasm"
        )
          reject();
        else resolve(data);
      };
      worker.postMessage({ ...request, protocolVersion }, transfer);
    });
  }
  try {
    const ready = await exchange(
      {
        type: "initialize",
        bundle: { id: modelId, version: "1" },
        modelId,
        modelBuffer,
      },
      [modelBuffer],
    );
    if (ready.type !== "ready") throw new Error("Worker unavailable");
    const samples = [];
    for (let requestId = 0; requestId < warmups + count; requestId++) {
      const result = await exchange({ type: "classify", requestId, input });
      if (
        result.type !== "result" ||
        result.decision.kind !== "target" ||
        result.decision.label !== expected.label.toLowerCase() ||
        !(Math.abs(result.decision.confidence - expected.score) < 1e-5)
      )
        throw new Error("Unexpected decision");
      if (requestId >= warmups) samples.push(result.timings.totalMs);
    }
    return samples;
  } finally {
    worker.terminate();
  }
}

export async function measureSynthetic(page, server, modelId) {
  const workerUrl = server.paths.find((path) =>
    /^\/assets\/candidateInference\.worker-.*\.js$/.test(path),
  );
  check(workerUrl, "benchmark.worker.missing");
  const count = 50,
    warmups = 5;
  const samples = await page.evaluate(classify, {
    workerUrl,
    modelId,
    protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    expected: expected[modelId],
    input: syntheticInput(),
    warmups,
    count,
  });
  check(
    samples.length === count && samples.every((n) => Number.isFinite(n) && n >= 0),
    "benchmark.worker.count",
  );
  return { warmups, totalMs: distribution(samples) };
}
