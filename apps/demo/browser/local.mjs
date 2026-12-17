import { parseArgs } from "node:util";

import { expected, sweep, syntheticInput } from "../benchmark/synthetic.mjs";
import { startLocal } from "../scripts/local.mjs";
import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../src/inference/candidateInferenceProtocol.ts";
import { LANDMARK_WORKER_PROTOCOL_VERSION } from "../src/landmarks/protocol.ts";
import { exerciseAccuracy } from "./accuracy.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

const { values } = parseArgs({
  options: {
    "comparison-root": { type: "string" },
    "task-root": { type: "string" },
    canvas: { type: "string" },
    "full-accuracy": { type: "boolean" },
    diagnostics: { type: "boolean" },
    manual: { type: "boolean" },
    paired: { type: "boolean" },
  },
});

function prepare() {
  return startLocal({
    port: 0,
    comparisonRoot: values["comparison-root"],
    taskRoot: values["task-root"],
  });
}

// Observe the app's own workers. The camera generates pixels without hands.
// Inject sweeps only after both workers are ready and the page is offline.
function observeWorkers({ landmark, inference }) {
  const probe = { active: new Set(), frames: 0, failures: 0, inference: null, last: null };
  window.__probe = probe;
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      probe.active.add(this);
      this.addEventListener("message", (event) => {
        const data = event.data;
        if (data.type === "failure") probe.failures++;
        if (data.protocolVersion === landmark && data.type === "frame") {
          if (!data.valid) probe.failures++;
          data.relativeTimestampUs = Math.round((probe.frames++ * 1_000_000) / 30);
          data.taskTimestampMs = Math.floor(data.relativeTimestampUs / 1_000);
          if (probe.sweep?.length) data.hands = probe.sweep.shift();
        }
        if (data.protocolVersion !== inference) return;
        if (data.type === "ready") {
          probe.inference = this;
          probe.frames = 0;
          probe.result = null;
        }
        // Reserved requests test malformed clips without changing the page's result.
        if (data.requestId === Number.MAX_SAFE_INTEGER) {
          event.stopImmediatePropagation();
          probe.last = data;
        } else if (data.type === "result") probe.result = data;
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

async function checkRejection(page, reason) {
  const { frames } = syntheticInput();
  if (reason === "too_short") frames.pop();
  else {
    const [first, second] = frames[0].hands;
    frames[0].hands = [
      first,
      { ...first, detectorIndex: 1, slotId: second.slotId, trackingId: second.slotId },
    ];
  }
  await page.evaluate(
    (message) => {
      window.__probe.last = null;
      window.__probe.inference.postMessage(message);
    },
    {
      type: "classify",
      protocolVersion: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
      requestId: Number.MAX_SAFE_INTEGER,
      input: {
        frames,
        sourceMirrorState: "not_mirrored",
        quality: { timestampDiscontinuityCount: 0, gaps: [] },
      },
    },
  );
  await page.waitForFunction(() => !!window.__probe.last);
  const result = await page.evaluate(() => window.__probe.last);
  check(
    result.type === "result" &&
      result.decision.kind === "abstain" &&
      result.reason === reason &&
      (!result.comparisons ||
        result.comparisons.every(
          (row) => row.reason === reason && row.decision.kind === "abstain",
        )),
    "demo.desktop.rejection",
  );
}

async function runSweep(page, id) {
  await page.evaluate((hands) => {
    window.__probe.sweep = hands;
  }, sweep);
  const meter = page.locator(".prediction meter");
  await meter.waitFor();
  const result = await page.evaluate(() => window.__probe.result);
  check(
    result?.backend === "wasm" &&
      result.bundle.id === id &&
      result.rankedScores.length === 5 &&
      result.decision.kind === "target",
    "demo.model.contract",
  );
  const { label, confidence } = result.decision;
  const text = await page.locator(".prediction strong").innerText();
  const score = await meter.evaluate((m) => m.value);
  const percentage = await page.locator(".prediction b").innerText();
  check(
    text === expected[id].label &&
      Math.abs(score - expected[id].score * 100) < 0.001 &&
      percentage === Math.round(expected[id].score * 1000) / 10 + "%",
    "demo.desktop.render",
  );
  check(
    label === expected[id].label.toLowerCase() && Math.abs(confidence - expected[id].score) < 1e-5,
    "demo.desktop.topLabel",
  );
  return result;
}

const modelPath = (id) => "/comparison/" + id + ".onnx";

async function checkCorruption(page, traffic, id) {
  // Flip a byte after staging. Even a damaged peer must prevent activation.
  traffic.interceptOnce.set(modelPath(id), corruptModel);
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

async function corruptModel(route) {
  const response = await route.fetch({ maxRedirects: 0 });
  const bytes = await response.body();
  bytes[0] ^= 1;
  await route.fulfill({ response, body: bytes });
}

async function exercise({ page, server, traffic, step }) {
  step("verified desktop models and MediaPipe hand tracking");
  const ids = server.comparisons;
  check(server.recognition && ids.length, "demo.verifiedAssets.required");
  check(
    Object.keys(expected)
      .filter((id) => ids.includes(id))
      .join() === ids.join(),
    "demo.models.unexpected",
  );
  check(
    !server.paths.some(
      (path) =>
        path.startsWith("/models/candidate/") ||
        path.includes("pose_landmarker") ||
        path.includes("attention-gru"),
    ),
    "demo.models.unusedAssets",
  );
  const downloads = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith(".onnx")) downloads.push(path);
  });
  await page.addInitScript(observeWorkers, {
    landmark: LANDMARK_WORKER_PROTOCOL_VERSION,
    inference: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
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
  }
  await waitMode(page, "Recognition");
  check(
    await page.evaluate(() => !("__signlabBenchmark" in window)),
    "demo.local.unexpectedRecorder",
  );
  check(
    !downloads.length && (await page.evaluate(() => window.__probe.active.size === 0)),
    "demo.worker.automatic",
  );
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const capture = media.getUserMedia.bind(media);
    media.getUserMedia = (constraints) => {
      window.__probe.rate = constraints.video?.frameRate?.ideal;
      return capture(constraints);
    };
  });
  check(
    !(await page.locator(".model-settings").evaluate((el) => el.open)) &&
      !(await page.locator("main").innerText()).includes(expected[ids[0]].name),
    "demo.selector.collapsed",
  );
  await page.locator(".model-settings summary").click();
  const selector = page.getByRole("combobox", { name: "Model", exact: true });
  const compare = page.getByRole("checkbox", { name: "Compare on the same gesture" });
  check(
    (
      await selector.locator("option").evaluateAll((options) => options.map((o) => o.value))
    ).join() === ids.join(),
    "demo.selector.options",
  );
  check((await selector.inputValue()) === ids[0], "demo.desktop.default");
  check(
    (await selector.locator("option").allTextContents()).join() ===
      ids.map((id) => expected[id].name).join(),
    "demo.selector.labels",
  );
  if (ids.length > 1)
    check((await compare.isEnabled()) && !(await compare.isChecked()), "demo.compare.optIn");
  else check(!(await compare.count()) || (await compare.isDisabled()), "demo.compare.unavailable");

  const decisions = new Map();
  // Compare with the last installed model as primary to catch accidental
  // substitution of the default classifier for the user's selection.
  const passes = ids.map((id) => [id]);
  if (ids.length > 1) passes.push([ids.at(-1), ...ids.slice(0, -1)]);
  for (const [index, models] of passes.entries()) {
    const id = models[0];
    const all = models.length > 1;
    step(all ? "compare identical desktop sweep" : "single desktop sweep " + id);
    if (index) await selector.selectOption(id);
    if (all) await compare.check();
    await start(page, index);
    await waitForFrames(page, 3);
    check((await page.evaluate(() => window.__probe.rate)) === 30, "demo.desktop.frameRate");
    check(
      (await selector.isDisabled()) && (!(await compare.count()) || (await compare.isDisabled())),
      "demo.selector.busy",
    );
    check(
      downloads.splice(0).sort().join() === models.map(modelPath).sort().join(),
      "demo.models.downloads",
    );

    const requests = traffic.requests;
    await page.context().setOffline(true);
    const viewport = page.viewportSize();
    const readPositions = () =>
      page.evaluate(() => {
        const top = (selector) =>
          document.querySelector(selector).getBoundingClientRect().top + scrollY;
        return [top(".camera-actions"), top(".tracking-details")];
      });
    await page.setViewportSize({ width: 320, height: 800 });
    const before = await readPositions();
    const result = await runSweep(page, id);
    const after = await readPositions();
    check(
      before.every((y, i) => Math.abs(y - after[i]) < 1),
      "demo.desktop.predictionShift",
    );
    check(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "demo.desktop.overflow",
    );
    await page.setViewportSize(viewport);
    if (all) {
      check(result.comparisons?.length === models.length, "demo.compare.count");
      for (const [i, item] of result.comparisons.entries())
        check(
          item.modelId === models[i] &&
            JSON.stringify(item.decision) === JSON.stringify(decisions.get(item.modelId)),
          "demo.compare.mismatch",
        );
      const rendered = await page.locator(".comparison b").allTextContents();
      check(
        rendered.join() === models.map((model) => expected[model].label).join(),
        "demo.compare.visible",
      );
    } else {
      check(!result.comparisons, "demo.compare.unexpected");
      decisions.set(id, result.decision);
    }
    await checkRejection(page, "multiple_hands");
    await checkRejection(page, "too_short");
    check(requests === traffic.requests, "demo.network.duringRecognition");
    await stopWorkers(page);
    await page.context().setOffline(false);
    check(await selector.isEnabled(), "demo.selector.stopped");
  }

  step("damaged desktop classifier rejected by inference worker");
  await checkCorruption(page, traffic, ids[0]);
  step("restart after corruption and release on navigation");
  await page.reload();
  await waitMode(page, "Recognition");
  await start(page);
  await waitForFrames(page, 3);
  await stopWorkers(page, true);
  await exerciseAccuracy({
    page,
    traffic,
    step,
    ids,
    full: !!values["full-accuracy"],
    diagnostics: !!values.diagnostics,
    manual: !!values.manual,
    paired: !!values.paired,
  });
}

await run("on-device recognition", prepare, exercise, values.canvas, {
  pacedCanvas: values.diagnostics || values.manual || values.paired,
});
