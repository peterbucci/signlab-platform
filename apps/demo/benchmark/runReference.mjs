// Adapted from the pinned SignLab browser reference runner. All assets are
// verified and staged by the same loopback server used for the local demo.
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

import { check, createCheckedContext, start, stop, waitMode } from "../browser/checks.mjs";
import { budgets, candidatePrefix, comparisonModels } from "../scripts/assets.mjs";
import { startLocal } from "../scripts/local.mjs";
import { distribution } from "../src/performance/measurements.ts";
import { aggregatePass } from "./report.mjs";
import { measureSynthetic } from "./synthetic.mjs";

function settings() {
  const { values } = parseArgs({
    options: {
      pairs: { type: "string", default: "3" },
      seconds: { type: "string", default: "60" },
      video: { type: "string" },
      canvas: { type: "boolean", default: false },
      "paced-canvas": { type: "boolean", default: false },
      desktop: { type: "boolean", default: false },
      visible: { type: "boolean", default: false },
      gpu: { type: "boolean", default: false },
      "hand-only": { type: "boolean", default: false },
      "no-stages": { type: "boolean", default: false },
      "bundle-root": { type: "string" },
      "task-root": { type: "string" },
    },
  });
  const pairs = Number(values.pairs);
  const seconds = Number(values.seconds);
  const desktop = values.desktop;
  check(!(desktop && (values.gpu || values["hand-only"])), "benchmark.desktop.conflict");
  check(
    !(values.canvas && values["paced-canvas"]) &&
      Number.isSafeInteger(pairs) &&
      pairs > 0 &&
      Number.isSafeInteger(seconds) &&
      seconds > 0 &&
      seconds * 1000 <= 2 ** 31 - 1,
    "benchmark.options.invalid",
  );
  return {
    pairs,
    seconds,
    desktop,
    frameRate: desktop ? 30 : 20,
    canvas: values["paced-canvas"] || (desktop && !values.canvas) ? "paced-canvas" : values.canvas,
    visible: values.visible,
    handOnly: values["hand-only"],
    gpu: values.gpu,
    profile: !values["no-stages"],
    video: values.video,
    bundleRoot: values["bundle-root"],
    taskRoot: values["task-root"],
  };
}

// Fail before launching a browser if the optional source is not a local Y4M
// recording at the reference resolution and rate. Never log its path or header.
async function approvedVideo(path, frameRate) {
  check(path.toLowerCase().endsWith(".y4m"), "benchmark.video.extension");
  const file = await open(resolve(path), "r");
  try {
    check((await file.stat()).isFile(), "benchmark.video.file");
    const { buffer, bytesRead } = await file.read(Buffer.alloc(1024), 0, 1024, 0);
    const header = buffer.toString("ascii", 0, bytesRead).split("\n")[0];
    const fields = header.split(" ");
    const rate = fields.find((field) => field.startsWith("F"))?.match(/^F(\d+):(\d+)$/);
    check(
      fields[0] === "YUV4MPEG2" &&
        fields.includes("W640") &&
        fields.includes("H480") &&
        rate &&
        Number(rate[2]) > 0 &&
        Number(rate[1]) / Number(rate[2]) === frameRate,
      "benchmark.video.format",
    );
    return resolve(path);
  } finally {
    await file.close();
  }
}

class GpuUnavailable extends Error {}

async function measurePass(
  { context, traffic },
  server,
  { seconds, profile, gpu, desktop, frameRate },
  cold,
) {
  const page = await context.newPage();
  page.on("pageerror", () => traffic.errors++);
  let downloads = 0;
  let desktopDownloads = 0;
  let poseDownloads = 0;
  page.on("request", (request) => {
    if (request.url() === server.origin + candidatePrefix + "model.onnx") downloads++;
    if (request.url() === server.origin + "/comparison/desktop-dense.onnx") desktopDownloads++;
    if (request.url() === server.origin + "/models/mediapipe/pose_landmarker_lite.task")
      poseDownloads++;
  });
  try {
    if (gpu) {
      await page.addInitScript(() => {
        window.__signlabBenchmarkGpu = "requested";
      });
    }
    await page.goto(server.origin);
    await waitMode(page, "Recognition");
    // Playwright routing disables HTTP caching. Only the explicitly verified
    // model cache should avoid downloading the candidate on the warm pass.
    check(downloads === (cold ? 1 : 0), "benchmark.cache.mismatch");
    if (desktop) {
      const selector = page.getByRole("combobox", { name: "Model", exact: true });
      await selector.selectOption("desktop-dense");
      check((await selector.inputValue()) === "desktop-dense", "benchmark.desktop.selection");
    }
    await start(page);
    await page.waitForFunction(
      () =>
        window.__signlabBenchmark?.ready === true ||
        (window.__signlabBenchmarkGpu &&
          !["requested", "webgl2"].includes(window.__signlabBenchmarkGpu)),
      undefined,
      { timeout: 60000 },
    );
    if (gpu)
      check(
        await page.evaluate(() => window.__signlabBenchmarkGpu === "webgl2"),
        "benchmark.gpu.unconfirmed",
      );
    if (desktop) check(desktopDownloads === 1 && poseDownloads === 0, "benchmark.desktop.assets");
    check(
      await page.evaluate((expectedRate) => {
        const { width, height, frameRate } = window.__camera.tracks.at(-1).getSettings();
        return width === 640 && height === 480 && frameRate === expectedRate;
      }, frameRate),
      "benchmark.camera.format",
    );
    const before = traffic.requests;
    await context.setOffline(true);
    await delay(seconds * 1000);
    await page.evaluate(() => window.__signlabBenchmark.drain());
    await stop(page);
    const result = aggregatePass(await page.evaluate(() => window.__signlabBenchmark.finish()));
    check(
      profile ? result.timingMs.hand.count > 0 : result.timingMs.hand.count === 0,
      "benchmark.stages.missing",
    );
    if (desktop && profile) check(result.timingMs.pose.max === 0, "benchmark.desktop.pose");
    check(traffic.requests === before, "benchmark.offline.failed");
    return result;
  } catch (error) {
    if (gpu) {
      const status = await page.evaluate(() => window.__signlabBenchmarkGpu);
      if (["unsupported", "software", "context-lost", "initialization-failed"].includes(status)) {
        // Wait for the ordinary failure path to stop the camera before allowing a fresh attempt.
        await page.waitForFunction(
          () =>
            window.__camera.tracks.length > 0 &&
            window.__camera.tracks.every((t) => t.readyState === "ended"),
          undefined,
          { timeout: 5000 },
        );
        throw new GpuUnavailable(status);
      }
    }
    throw error;
  } finally {
    await page.close();
    await context.setOffline(false);
  }
}

// Account for all requests including those triggered during navigation and shutdown.
let forbiddenRequests = 0;
async function closeCheckedContext({ context, traffic }) {
  await context.close();
  forbiddenRequests += traffic.forbidden;
  check(traffic.requests > 0 && !traffic.forbidden && !traffic.errors, "benchmark.browser.failed");
}

async function cameraWorkload(browser, server, options, canvas) {
  const pairs = [];
  for (let index = 0; index < options.pairs; index++) {
    const checked = await createCheckedContext(browser, server, canvas);
    try {
      stage = "cold camera pass";
      const cold = await measurePass(checked, server, options, true);
      stage = "warm camera pass";
      const warm = await measurePass(checked, server, options, false);
      pairs.push({ cold, warm });
    } finally {
      await closeCheckedContext(checked);
    }
  }
  const startup = (key) => distribution(pairs.map((pair) => pair[key].timingMs.startup));
  return { pairs, startupMs: { cold: startup("cold"), warm: startup("warm") } };
}

async function syntheticWorkload(browser, server) {
  const checked = await createCheckedContext(browser, server);
  try {
    const page = await checked.context.newPage();
    page.on("pageerror", () => checked.traffic.errors++);
    await page.goto(server.origin);
    await waitMode(page, "Recognition");
    return await measureSynthetic(page, server);
  } finally {
    await closeCheckedContext(checked);
  }
}

async function run(server, options, video) {
  const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  if (video) args.push("--use-file-for-fake-video-capture=" + video);
  stage = "Chromium launch";
  const browser = await chromium.launch({ headless: !options.visible, channel: "chromium", args });
  try {
    const camera = await cameraWorkload(browser, server, options, !video && options.canvas);
    if (video) return { approved: camera };
    // The pinned synthetic probe uses the six-class TCN. Its timings cannot
    // represent a five-class desktop classifier.
    if (options.desktop) return { generated: camera, browser: browser.version() };
    stage = "synthetic ONNX worker";
    const synthetic = await syntheticWorkload(browser, server);
    return { generated: camera, synthetic, browser: browser.version() };
  } catch (error) {
    if (!options.gpu || !(error instanceof GpuUnavailable)) throw error;
    // No failed pass contributes samples to a successful series. Use a new
    // context and fresh workers for exactly one brief, separately timed CPU retry.
    stage = "CPU retry";
    const checked = await createCheckedContext(browser, server, !video && options.canvas);
    try {
      const retry = await measurePass(
        checked,
        server,
        { ...options, gpu: false, seconds: 3 },
        true,
      );
      check(retry.gestures.late === 0, "benchmark.retry.stale");
      return {
        browser: browser.version(),
        failure: error.message,
        retry: { delegate: "CPU", startupMs: retry.timingMs.startup, frames: retry.frames },
      };
    } finally {
      await closeCheckedContext(checked);
    }
  } finally {
    await browser.close();
  }
}

let stage = "arguments";
let server;
try {
  const options = settings();
  stage = "approved Y4M input";
  const video =
    options.video === undefined ? undefined : await approvedVideo(options.video, options.frameRate);
  stage = "local model and tracking assets";
  server = await startLocal({
    port: 0,
    benchmark: true,
    profile: options.profile,
    handOnly: options.handOnly,
    bundleRoot: options.bundleRoot,
    taskRoot: options.taskRoot,
  });
  check(server.recognition, "benchmark.assets.missing");
  check(
    !options.desktop || server.comparisons.includes("desktop-dense"),
    "benchmark.desktop.missing",
  );
  check(
    server.paths.includes("/models/mediapipe/pose_landmarker_lite.task") === !options.handOnly,
    "benchmark.pose.staging",
  );
  const base = await run(server, options);
  const signed = video && !base.failure ? await run(server, options, video) : {};
  const failed = base.failure ? base : signed.failure ? signed : null;
  const report = {
    generatedSource: options.canvas === true ? "canvas" : options.canvas || "chromium-camera",
    format: options.desktop
      ? "signlab-browser-desktop/1"
      : failed
        ? "signlab-browser-unavailable/1"
        : "signlab-browser-reference/3",
    ...(options.desktop && {
      modelId: "desktop-dense",
      modelSha256: comparisonModels["desktop-dense"].sha256,
    }),
    requestedDelegate: options.gpu ? "GPU" : "CPU",
    // A live WebGL2 context cannot prove which kernels a task delegated.
    delegate: failed ? "unavailable" : options.gpu ? "unverified" : "CPU",
    ...(failed && { failure: failed.failure, retry: failed.retry }),
    visible: options.visible,
    stages: options.profile,
    tracking: options.desktop ? "single-hand" : options.handOnly ? "hands" : "hands-and-pose",
    browser: "Chromium " + base.browser,
    node: process.version,
    buildSha256: server.buildSha256,
    manifestSha256: budgets.candidateBundle.manifestSha256,
    camera: {
      width: 640,
      height: 480,
      frameRate: options.frameRate,
      secondsPerPass: options.seconds,
    },
    workloads: failed ? {} : { generated: base.generated, ...signed, synthetic: base.synthetic },
    forbiddenRequests,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch (error) {
  const code = error.message?.match(/(?:benchmark|demo)\.[a-zA-Z.]+/)?.[0] ?? "browser.error";
  console.error("Benchmark failed during " + stage + " (" + code + ").");
  process.exitCode = 1;
} finally {
  await server?.close();
}
