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
  const probe = { active: new Set(), frames: 0, failures: 0, inference: null, last: null };
  window.__probe = probe;

  // Simulate a 300 ms sweep on a 20 FPS source. Only replace coordinates and
  // the clock. Exercise the live detector, exported model and rendered decision.
  function injectSweep(data, i) {
    data.relativeTimestampUs = i * 50000;
    data.taskTimestampMs = i * 50;
    if (i > 22) return;
    const t = Math.max(0, Math.min(i - 10, 6)) / 20;
    const points = Array.from({ length: 21 }, (_, j) => ({
      x: Math.fround(0.3 + (j % 5) * 0.02 + 0.5 * t),
      y: Math.fround(0.42 - Math.floor(j / 5) * 0.03),
      z: Math.fround(-j * 0.002),
      presence: null,
      visibility: null,
    }));
    data.hands[0] = {
      ...data.hands[0],
      present: true,
      detectorIndex: 0,
      trackingId: "hand_0",
      handedness: "left",
      handednessConfidence: 0.98,
      imageLandmarks: points,
      worldLandmarks: points,
    };
  }

  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      probe.active.add(this);
      this.addEventListener("message", (event) => {
        const data = event.data;
        if (data.type === "failure") probe.failures++;
        if (data.protocolVersion === "signlab-landmark-worker/1" && data.type === "frame") {
          if (data.valid) {
            if (probe.sweep) injectSweep(data, probe.frames);
            probe.frames++;
          } else probe.failures++;
        }
        if (data.protocolVersion !== "signlab-candidate-inference-worker/2") return;
        if (data.type === "ready") probe.inference = this;
        if (data.requestId === Number.MAX_SAFE_INTEGER) {
          event.stopImmediatePropagation();
          probe.last = data;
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

async function infer(page, event) {
  await page.evaluate((input) => {
    window.__probe.last = null;
    window.__probe.inference.postMessage({
      type: "classify",
      protocolVersion: "signlab-candidate-inference-worker/2",
      requestId: Number.MAX_SAFE_INTEGER,
      input,
    });
  }, event);
  await page.waitForFunction(() => !!window.__probe.last);
  const result = await page.evaluate(() => window.__probe.last);
  check(result.type === "result" && result.backend === "wasm", "demo.inference.failed");
  return result;
}

async function exerciseAlternatives(page, server, traffic, step) {
  const selector = page.getByRole("combobox", { name: "Model", exact: true });
  if (!server.comparisons.length) {
    check((await selector.count()) === 0, "demo.selector.unavailable");
    return;
  }
  const ids = ["tcn", ...server.comparisons];
  check(
    (
      await selector.locator("option").evaluateAll((options) => options.map((o) => o.value))
    ).join() === ids.join(),
    "demo.selector.options",
  );
  const compare = page.getByRole("checkbox", { name: "Compare on the same gesture" });
  const input = syntheticInput();
  const longer = {
    ...input,
    frames: Array.from({ length: 16 }, (_, index) => ({
      ...input.frames[0],
      hands: [input.frames[0].hands[0], input.frames[1].hands[1]],
      relativeTimestampUs: index * 50000,
    })),
    quality: { timestampDiscontinuityCount: 0, gaps: [] },
  };
  const decisions = new Map();
  let calls = 1;
  for (const id of [...server.comparisons, "tcn"]) {
    const all = id === "tcn";
    step(all ? "compare identical landmarks" : "single alternative " + id);
    await selector.selectOption(id);
    if (all) await compare.check();
    await start(page, calls++);
    await waitForFrames(page, 1);
    check((await selector.isDisabled()) && (await compare.isDisabled()), "demo.selector.busy");
    const requests = traffic.requests;
    await page.context().setOffline(true);
    if (id === "desktop-dense") {
      const multiple = await infer(page, input);
      check(multiple.reason === "multiple_hands", "demo.desktop.mixed");
      const short = await infer(page, { ...longer, frames: longer.frames.slice(0, 9) });
      check(
        short.decision.kind === "abstain" && short.reason === "too_short",
        "demo.desktop.short",
      );
    }
    const result = await infer(page, longer);
    if (all) {
      check(result.comparisons?.length === ids.length, "demo.compare.count");
      decisions.set(id, result.decision);
      const mixed = await infer(page, input);
      check(
        mixed.comparisons.every((row) =>
          row.modelId === "desktop-dense"
            ? row.reason === "multiple_hands"
            : row.reason !== "multiple_hands",
        ),
        "demo.compare.mixed",
      );
      for (const [index, item] of result.comparisons.entries())
        check(
          item.modelId === ids[index] &&
            JSON.stringify(item.decision) === JSON.stringify(decisions.get(item.modelId)),
          "demo.compare.mismatch",
        );
    } else {
      check(
        result.bundle.id === id && result.rankedScores.length === 5 && !result.comparisons,
        "demo.model.contract",
      );
      decisions.set(id, result.decision);
    }
    check(requests === traffic.requests, "demo.network.duringRecognition");
    await stopWorkers(page);
    await page.context().setOffline(false);
    check(await selector.isEnabled(), "demo.selector.stopped");
  }

  // Flip a byte after the server has verified the private snapshot. Even in
  // compare mode no partially initialized set of classifiers may go live.
  step("tampered alternative rejected by inference worker");
  traffic.interceptOnce.set("/comparison/" + server.comparisons[0] + ".onnx", corruptModel);
  await page.getByRole("button", { name: "Start camera", exact: true }).click();
  await page.getByRole("button", { name: "Retry setup" }).waitFor();
  await page.waitForFunction(
    () =>
      window.__probe.active.size === 0 &&
      window.__camera.tracks.every((t) => t.readyState === "ended"),
  );
  check(
    await page.evaluate(() => window.__probe.failures === 1 && !window.__probe.inference),
    "demo.comparison.corrupt",
  );
}

async function exercise({ page, server, traffic, step }) {
  const desktop = server.comparisons.includes("desktop-dense");
  step("verified local model and MediaPipe tasks");
  check(server.recognition, "demo.verifiedAssets.required");
  await page.addInitScript(observeWorkers);

  step("tampered model rejected");
  traffic.interceptOnce.set(candidatePrefix + "model.onnx", corruptModel);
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
  if (desktop) {
    const selector = page.getByRole("combobox", { name: "Model", exact: true });
    check((await selector.inputValue()) === "desktop-dense", "demo.desktop.default");
    check(
      await page.getByRole("checkbox", { name: "Compare on the same gesture" }).isDisabled(),
      "demo.desktop.compare",
    );
    await selector.selectOption("tcn");
  }
  await start(page);
  step("MediaPipe frames and ONNX readiness");
  await waitForFrames(page, 3);

  step("offline ONNX synthetic event");
  const requests = traffic.requests;
  await page.context().setOffline(true);
  const count = await page.evaluate(() => window.__probe.frames);
  const { decision, rankedScores } = await infer(page, syntheticInput());
  check(
    decision.kind === "target" &&
      decision.label === "yes" &&
      Math.abs(decision.confidence - 0.52652) < 0.001 &&
      rankedScores.length === 6,
    "demo.inference.mismatch",
  );
  await waitForFrames(page, count + 3);
  check(requests === traffic.requests, "demo.network.duringRecognition");
  step("stop tracks and workers");
  await stopWorkers(page);
  await page.context().setOffline(false);

  await exerciseAlternatives(page, server, traffic, step);

  step("verified cache with manifest unavailable");
  traffic.interceptOnce.set(candidatePrefix + "manifest.json", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  await page.reload();
  await waitMode(page, "Recognition");
  if (desktop)
    await page.evaluate(() => {
      window.__probe.sweep = true;
    });
  await start(page);
  await waitForFrames(page, 2);
  if (desktop) {
    step("desktop short sweep and top label below 50 percent");
    await page.locator(".prediction strong").filter({ hasText: /^No$/ }).waitFor();
    const score = await page.locator(".prediction meter").evaluate((m) => m.value);
    // Original #459 weights and Python preprocessing give 0.46325 for this clip.
    check(Math.abs(score - 46.325) < 0.01, "demo.desktop.topLabel");
  }
  step("release on navigation");
  await stopWorkers(page, true);
}

async function corruptModel(route) {
  const response = await route.fetch({ maxRedirects: 0 });
  const bytes = await response.body();
  bytes[0] ^= 1;
  await route.fulfill({ response, body: bytes });
}

await run("on-device recognition", prepare, exercise, values.canvas);
