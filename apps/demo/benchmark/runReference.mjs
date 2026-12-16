// Adapted from the pinned SignLab browser reference runner. All assets are
// verified and staged by the same loopback server used for the local demo.
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

import { check, createCheckedContext, start, stop, waitMode } from "../browser/checks.mjs";
import { comparisonModels } from "../scripts/assets.mjs";
import { startLocal } from "../scripts/local.mjs";
import { distribution } from "../src/performance/measurements.ts";
import { measureSynthetic } from "./synthetic.mjs";
import { aggregatePass } from "./report.mjs";

function settings() {
  const { values } = parseArgs({
    options: {
      pairs: { type: "string", default: "3" },
      seconds: { type: "string", default: "60" },
      video: { type: "string" },
      canvas: { type: "boolean", default: false },
      "paced-canvas": { type: "boolean", default: false },
      // Earlier desktop benchmarks used this flag. The same mode is now standard.
      desktop: { type: "boolean" },
      model: { type: "string" },
      visible: { type: "boolean", default: false },
      "no-stages": { type: "boolean", default: false },
      "comparison-root": { type: "string" },
      "task-root": { type: "string" },
    },
  });
  const pairs = Number(values.pairs);
  const seconds = Number(values.seconds);
  check(
    values.model === undefined || Object.hasOwn(comparisonModels, values.model),
    "benchmark.model.unknown",
  );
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
    modelId: values.model,
    frameRate: 30,
    canvas: values.canvas || "paced-canvas",
    visible: values.visible,
    profile: !values["no-stages"],
    video: values.video,
    comparisonRoot: values["comparison-root"],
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

async function measurePass({ context, traffic }, server, { seconds, profile, modelId, frameRate }) {
  const page = await context.newPage();
  page.on("pageerror", () => traffic.errors++);
  const models = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".onnx")) models.push(request.url());
  });
  try {
    await page.goto(server.origin);
    await waitMode(page, "Recognition");
    await page.locator(".model-settings summary").click();
    const selector = page.getByRole("combobox", { name: "Model", exact: true });
    await selector.selectOption(modelId);
    check((await selector.inputValue()) === modelId, "benchmark.desktop.selection");
    await start(page);
    await page.waitForFunction(() => window.__signlabBenchmark?.ready, undefined, {
      timeout: 60000,
    });
    // The warm pass reuses the browser context. Each page starts fresh workers
    // and must fetch exactly one copy of its selected export.
    check(
      models.length === 1 && models[0] === server.origin + "/comparison/" + modelId + ".onnx",
      "benchmark.desktop.assets",
    );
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
    if (profile) check(result.timingMs.pose.max === 0, "benchmark.desktop.pose");
    check(traffic.requests === before, "benchmark.offline.failed");
    return result;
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
      const cold = await measurePass(checked, server, options);
      stage = "warm camera pass";
      const warm = await measurePass(checked, server, options);
      pairs.push({ cold, warm });
    } finally {
      await closeCheckedContext(checked);
    }
  }
  const startup = (key) => distribution(pairs.map((pair) => pair[key].timingMs.startup));
  return { pairs, startupMs: { cold: startup("cold"), warm: startup("warm") } };
}

async function run(server, options, video) {
  const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  if (video) args.push("--use-file-for-fake-video-capture=" + video);
  stage = "Chromium launch";
  const browser = await chromium.launch({ headless: !options.visible, channel: "chromium", args });
  try {
    const camera = await cameraWorkload(browser, server, options, !video && options.canvas);
    if (video) return { approved: camera };
    stage = "desktop synthetic inference";
    const checked = await createCheckedContext(browser, server);
    try {
      const page = await checked.context.newPage();
      await page.goto(server.origin);
      await waitMode(page, "Recognition");
      const synthetic = await measureSynthetic(page, server, options.modelId);
      return { generated: camera, browser: browser.version(), synthetic };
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
    comparisonRoot: options.comparisonRoot,
    taskRoot: options.taskRoot,
  });
  check(server.recognition, "benchmark.assets.missing");
  options.modelId ??= server.comparisons[0];
  check(server.comparisons.includes(options.modelId), "benchmark.desktop.missing");
  check(
    !server.paths.some(
      (url) => url.startsWith("/models/candidate/") || url.endsWith("pose_landmarker_lite.task"),
    ),
    "benchmark.desktop.staging",
  );
  const base = await run(server, options);
  const signed = video ? await run(server, options, video) : {};
  const report = {
    generatedSource: options.canvas === true ? "canvas" : options.canvas,
    format: "signlab-browser-desktop/2",
    modelId: options.modelId,
    modelSha256: comparisonModels[options.modelId].sha256,
    requestedDelegate: "CPU",
    delegate: "CPU",
    visible: options.visible,
    stages: options.profile,
    tracking: "single-hand",
    browser: "Chromium " + base.browser,
    node: process.version,
    buildSha256: server.buildSha256,
    camera: {
      width: 640,
      height: 480,
      frameRate: options.frameRate,
      secondsPerPass: options.seconds,
    },
    workloads: { generated: base.generated, ...signed, synthetic: base.synthetic },
    forbiddenRequests,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch (error) {
  if (stage === "arguments" && error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    console.error(
      "Desktop benchmarks use CPU and single-hand tracking. Choose a model with --model=<desktop-id>.",
    );
  } else {
    const code = error.message?.match(/(?:benchmark|demo)\.[a-zA-Z.]+/)?.[0] ?? "browser.error";
    console.error("Benchmark failed during " + stage + " (" + code + ").");
  }
  process.exitCode = 1;
} finally {
  await server?.close();
}
