import { parseArgs } from "node:util";

import { candidatePrefix } from "../scripts/assets.mjs";
import { syntheticInput } from "../benchmark/synthetic.mjs";
import { startLocal } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

function options() {
  try {
    return parseArgs({
      options: {
        "bundle-root": { type: "string" },
        "task-root": { type: "string" },
        canvas: { type: "string" },
      },
    }).values;
  } catch {
    throw new Error("demo.options.invalid");
  }
}

const values = options();
function prepare() {
  return startLocal({
    port: 0,
    bundleRoot: values["bundle-root"],
    taskRoot: values["task-root"],
  });
}

// Observe the application's own workers. The generated camera has no signing hands.
// Reserve one request for synthetic landmarks and keep its reply out of live UI state.
function observeWorkers() {
  const probe = { active: new Set(), frames: 0, failures: 0, inference: null, accepted: null };
  window.__probe = probe;
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      probe.active.add(this);
      this.addEventListener("message", (event) => {
        const data = event.data;
        if (data.type === "failure") probe.failures++;
        if (data.protocolVersion === "signlab-landmark-worker/1" && data.type === "frame") {
          if (data.valid) probe.frames++;
          else probe.failures++;
        }
        if (data.protocolVersion !== "signlab-candidate-inference-worker/1") return;
        if (data.type === "ready") probe.inference = this;
        if (data.requestId === Number.MAX_SAFE_INTEGER) {
          event.stopImmediatePropagation();
          probe.accepted =
            data.type === "result" &&
            data.backend === "wasm" &&
            data.decision.kind === "target" &&
            data.decision.label === "yes" &&
            data.rankedScores.length === 6;
        }
      });
    }

    terminate() {
      probe.active.delete(this);
      if (probe.inference === this) probe.inference = null;
      super.terminate();
    }
  };
}

async function waitForFrames(page, minimum) {
  await page.waitForFunction(
    (min) => {
      const probe = window.__probe;
      const count = document.querySelector('[data-testid="processed-frames"]');
      return (
        probe.failures || (probe.inference && probe.frames >= min && Number(count?.textContent) > 0)
      );
    },
    minimum,
    { timeout: 60000 },
  );
  check(await page.evaluate(() => window.__probe.failures === 0), "demo.worker.failed");
}

async function stopWorkers(page, navigate = false) {
  await stop(page, navigate);
  await page.waitForFunction(() => window.__probe.active.size === 0);
  check(await page.evaluate(() => window.__probe.failures === 0), "demo.worker.failed");
}

async function exercise({ page, server, traffic, step }) {
  step("verified local model and MediaPipe tasks");
  check(server.recognition, "demo.verifiedAssets.required");
  await page.addInitScript(observeWorkers);

  step("tampered model rejected");
  traffic.interceptOnce.set(candidatePrefix + "model.onnx", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const bytes = await response.body();
    bytes[0] ^= 1;
    await route.fulfill({ response, body: bytes });
  });
  await page.goto(server.origin);
  if (values.canvas !== undefined) {
    step("simulated camera prerequisites");
    const support = await page.evaluate(() => ({
      camera: typeof navigator.mediaDevices?.getUserMedia === "function",
      canvasStream: typeof HTMLCanvasElement.prototype.captureStream === "function",
      videoClock: typeof HTMLVideoElement.prototype.requestVideoFrameCallback === "function",
      bitmap: typeof createImageBitmap === "function",
      workers: typeof Worker === "function",
      mockInstalled: Boolean(window.__camera),
    }));
    console.log(values.canvas, page.context().browser().version(), support);
    check(Object.values(support).every(Boolean), "demo.camera.unsupported");
    step("tampered model rejected");
  }
  await waitMode(page, "Preview only");
  check(traffic.interceptOnce.size === 0, "demo.corruption.missing");
  await start(page);
  check(await page.evaluate(() => window.__probe.active.size === 0), "demo.corruption.activated");
  await stop(page);

  step("verified model and generated camera");
  await page.reload();
  await waitMode(page, "Recognition");
  check(
    await page.evaluate(() => !("__signlabBenchmark" in window)),
    "demo.local.unexpectedRecorder",
  );
  check(await page.evaluate(() => window.__probe.active.size === 0), "demo.worker.automatic");
  await start(page);
  step("MediaPipe frames and ONNX readiness");
  await waitForFrames(page, 3);

  step("offline ONNX synthetic event");
  const requests = traffic.requests;
  await page.context().setOffline(true);
  const count = await page.evaluate((input) => {
    window.__probe.inference.postMessage({
      type: "classify",
      protocolVersion: "signlab-candidate-inference-worker/1",
      requestId: Number.MAX_SAFE_INTEGER,
      input,
    });
    return window.__probe.frames;
  }, syntheticInput());
  await page.waitForFunction(() => window.__probe.accepted !== null);
  check(await page.evaluate(() => window.__probe.accepted), "demo.inference.mismatch");
  await waitForFrames(page, count + 3);
  check(requests === traffic.requests, "demo.network.duringRecognition");
  step("stop tracks and workers");
  await stopWorkers(page);
  await page.context().setOffline(false);

  step("verified cache with manifest unavailable");
  traffic.interceptOnce.set(candidatePrefix + "manifest.json", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  await page.reload();
  await waitMode(page, "Recognition");
  await start(page);
  await waitForFrames(page, 2);
  step("release on navigation");
  await stopWorkers(page, true);
}

await run("on-device recognition", prepare, exercise, values.canvas);
