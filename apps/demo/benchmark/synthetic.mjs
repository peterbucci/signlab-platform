import { distribution } from "../src/performance/measurements.ts";
import fixtures from "../fixtures/candidate-runtime-goldens-v1.json" with { type: "json" };
import { candidatePrefix, sha256 } from "../scripts/assets.mjs";
import { check } from "../browser/checks.mjs";

export function syntheticInput() {
  const { frames, quality, sourceMirrorState } = fixtures.preprocessingCases.find(
    (entry) => entry.id === "gap_unmirrored",
  );
  const input = { frames, quality, sourceMirrorState };
  check(
    sha256(JSON.stringify(input)) ===
      "sha256:d8390053cb42d03fd85740225c7f7bda1d0efc9fe3e543d2c364b168bebb05bd",
    "demo.fixture.changed",
  );
  return input;
}

// Sent to an isolated browser page after the camera measurements have finished.
// Match the reference worker's own timer, excluding transport and DOM updates.
async function classify({ workerUrl, prefix, input, warmups, count }) {
  const manifest = await (await fetch(prefix + "manifest.json")).json();
  const buffers = await Promise.all(
    ["model", "feature_plan", "decision_policy"].map(async (role) => {
      const asset = manifest.assets.find((item) => item.role === role);
      return (await fetch(prefix + asset.locator.path)).arrayBuffer();
    }),
  );
  const worker = new Worker(workerUrl, { type: "module" });
  const protocolVersion = "signlab-candidate-inference-worker/1";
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
        bundle: { id: manifest.bundle_id, version: manifest.version },
        modelBuffer: buffers[0],
        featurePlanBuffer: buffers[1],
        decisionPolicyBuffer: buffers[2],
      },
      buffers,
    );
    if (ready.type !== "ready") throw new Error("Worker unavailable");
    const samples = [];
    for (let requestId = 0; requestId < warmups + count; requestId++) {
      const result = await exchange({ type: "classify", requestId, input });
      if (
        result.type !== "result" ||
        result.decision.kind !== "target" ||
        result.decision.label !== "yes"
      )
        throw new Error("Unexpected decision");
      if (requestId >= warmups) samples.push(result.timings.totalMs);
    }
    return samples;
  } finally {
    worker.terminate();
  }
}

export async function measureSynthetic(page, server) {
  const workerUrl = server.paths.find((path) =>
    /^\/assets\/candidateInference\.worker-.*\.js$/.test(path),
  );
  check(workerUrl, "benchmark.worker.missing");
  const count = 50,
    warmups = 5;
  const samples = await page.evaluate(classify, {
    workerUrl,
    prefix: candidatePrefix,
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
