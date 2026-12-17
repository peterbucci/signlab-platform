// Time the installed local application, including rendering. Replay accuracy is
// measured independently by experimentalReplay.mjs, never from these motions.
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { check, createCheckedContext, start, stop, waitMode } from "../browser/checks.mjs";
import { startLocal } from "../scripts/local.mjs";
import { CANDIDATE_INFERENCE_PROTOCOL_VERSION } from "../src/inference/candidateInferenceProtocol.ts";
import { LANDMARK_WORKER_PROTOCOL_VERSION, absentHandSlots } from "../src/landmarks/protocol.ts";
import { aggregatePass } from "./report.mjs";
import { sweep } from "./synthetic.mjs";

// One 1.5 s period. Withdraw the hand immediately after motion so that the
// detector's last retained frame precedes the entire six-frame settling period.
const period = Array.from({ length: 45 }, (_, i) => {
  if (i < 10) return sweep[0];
  if (i >= 28) return absentHandSlots();
  const hands = structuredClone(sweep[0]);
  for (const point of hands[0].imageLandmarks) point.x += (i - 9) * 0.015;
  return hands;
});

function injectMotion({ frames, count, landmark, inference, compare }) {
  let origin, cycle;
  const recognized = new Set();
  const requests = new Map();
  const probe = { enabled: false, complete: false, invalid: false, replies: 0, matched: 0 };
  window.__synthetic = probe;
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", ({ data }) => {
        if (!probe.enabled) return;
        if (data.type === "failure") probe.invalid = true;
        if (data.protocolVersion === landmark && data.type === "frame") {
          // Leave source timestamps and real losses intact. A delayed frame
          // skips its missed input positions instead of slowing the stimulus.
          origin ??= data.relativeTimestampUs;
          const slot = Math.round(((data.relativeTimestampUs - origin) * 30) / 1e6);
          cycle = Math.floor(slot / frames.length);
          if (cycle >= count) probe.complete = true;
          else if (data.valid) data.hands = frames[slot % frames.length];
        }
        if (data.protocolVersion === inference && data.type === "result") {
          if (
            data.bundle.id !== "desktop-dense" ||
            data.decision.kind !== "target" ||
            Boolean(data.experimental) !== compare ||
            (compare && data.experimental.decision.kind !== "target")
          )
            probe.invalid = true;
          probe.replies++;
          const motion = requests.get(data.requestId);
          if (motion >= 0 && motion < count) recognized.add(motion);
          requests.delete(data.requestId);
          probe.matched = recognized.size;
        }
      });
    }

    postMessage(data, ...args) {
      if (data.protocolVersion === inference && data.type === "classify")
        requests.set(data.requestId, cycle);
      super.postMessage(data, ...args);
    }
  };
}

async function measure(browser, server, count, compare) {
  const { context, traffic } = await createCheckedContext(browser, server, "paced-canvas");
  try {
    const page = await context.newPage();
    page.on("pageerror", () => traffic.errors++);
    const models = [];
    page.on("request", (request) => {
      if (request.url().endsWith(".onnx")) models.push(new URL(request.url()).pathname);
    });
    await page.addInitScript(injectMotion, {
      frames: period,
      count,
      compare,
      landmark: LANDMARK_WORKER_PROTOCOL_VERSION,
      inference: CANDIDATE_INFERENCE_PROTOCOL_VERSION,
    });
    await page.goto(server.origin);
    await waitMode(page, "Recognition");
    await page.locator(".model-settings summary").click();
    await page.getByRole("combobox", { name: "Model", exact: true }).selectOption("desktop-dense");
    const toggle = page.getByRole("checkbox", { name: /Dense \+ Attention v2/i });
    check(!(await toggle.isChecked()), "benchmark.default");
    if (compare) await toggle.check();
    await start(page);
    await page.waitForFunction(() => window.__signlabBenchmark?.ready);
    const required = ["/comparison/desktop-dense.onnx"];
    if (compare) required.push("/comparison/experimental.onnx");
    check(models.sort().join() === required.join(), "benchmark.models");
    const before = traffic.requests;
    await context.setOffline(true);
    check(
      await page.evaluate(() => {
        const { width, height, frameRate } = window.__camera.tracks.at(-1).getSettings();
        window.__synthetic.enabled = true;
        return width === 640 && height === 480 && frameRate === 30;
      }),
      "benchmark.camera",
    );
    await page.waitForFunction(
      () => window.__synthetic.complete || window.__synthetic.invalid,
      undefined,
      { timeout: 1500 * count + 15000 },
    );
    await page.evaluate(() => window.__signlabBenchmark.drain());
    const probe = await page.evaluate(() => window.__synthetic);
    await stop(page);
    const pass = aggregatePass(await page.evaluate(() => window.__signlabBenchmark.finish()));
    check(
      !probe.invalid &&
        probe.complete &&
        pass.gestures.replied === probe.replies &&
        pass.timingMs.hand.count > 0 &&
        pass.timingMs.pose.max === 0,
      "benchmark.workers",
    );
    check(
      traffic.requests === before && !traffic.errors && !traffic.forbidden,
      "benchmark.offline",
    );
    return {
      compare,
      ...pass,
      motions: count,
      missedReplies: count - probe.matched,
      extraReplies: probe.replies - probe.matched,
    };
  } finally {
    await context.close();
  }
}

let browser, server;
try {
  const { values } = parseArgs({
    options: {
      "candidate-root": { type: "string" },
      "candidate-sha256": { type: "string" },
      motions: { type: "string", default: "40" },
    },
  });
  const count = Number(values.motions);
  check(Number.isSafeInteger(count) && count > 0 && count <= 200, "benchmark.motions");
  check(values["candidate-root"] && values["candidate-sha256"], "benchmark.bundle");
  server = await startLocal({
    candidateRoot: values["candidate-root"],
    candidateSha256: values["candidate-sha256"],
    benchmark: true,
    profile: true,
  });
  check(server.comparisons.includes("desktop-dense"), "benchmark.original");
  browser = await chromium.launch({ channel: "chromium" });
  const passes = [];
  // Counterbalance startup order on the same device and build.
  for (const compare of [false, true, true, false]) {
    passes.push(await measure(browser, server, count, compare));
  }
  console.log(
    JSON.stringify({
      format: "signlab-experimental-live/1",
      browser: browser.version(),
      source: "paced-canvas-30fps-synthetic-withdrawal",
      passes,
    }),
  );
} catch (error) {
  const reason = /^benchmark\.[a-z.]+$/.test(error.message) ? error.message : error.name;
  console.error("Experimental timing failed (" + reason + "). Check the local bundle and browser.");
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
}
