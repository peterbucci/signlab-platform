import { spawnSync } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { check, createCheckedContext, start, stop, waitMode } from "../browser/checks.mjs";
import { comparisonModels } from "../scripts/assets.mjs";
import { startLocal } from "../scripts/local.mjs";
import { aggregatePass } from "./report.mjs";

// Read a verified fixed-rate source once per pass. The generated camera satisfies permission
// checks. Only local video frames reach the detector. Never run a physical camera.
function installPlayback() {
  const video = document.querySelector("video");
  const input = document.createElement("input");
  input.type = "file";
  input.hidden = true;
  document.body.append(input);
  const capture = window.createImageBitmap.bind(window);
  let file,
    callback,
    current,
    handle = 0;
  video.requestVideoFrameCallback = (next) => {
    callback = next;
    return ++handle;
  };
  video.cancelVideoFrameCallback = (id) => {
    if (id === handle) callback = undefined;
  };
  window.createImageBitmap = (frame, ...args) =>
    frame === video ? capture(current) : capture(frame, ...args);
  window.playSession = async (session) => {
    file ??= input.files[0];
    input.remove();
    const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    const header = bytes.indexOf(10) + 1;
    const rate = session.sourceFrameRate;
    const tags = new TextDecoder().decode(bytes.subarray(0, header)).trim().split(/\s+/);
    const step = 460806;
    const frames = Math.round((session.durationUs * rate) / 1_000_000);
    const timeUs = (i) => Math.round((i * 1_000_000) / rate);
    if (
      !header ||
      !tags.includes("F" + rate + ":1") ||
      timeUs(frames) !== session.durationUs ||
      file.size !== header + frames * step ||
      !callback
    )
      throw new Error("replay.source");
    const read = async (i) => {
      const offset = header + i * step + 6;
      return new VideoFrame(await file.slice(offset, offset + step - 6).arrayBuffer(), {
        format: "I420",
        codedWidth: 640,
        codedHeight: 480,
        timestamp: timeUs(i),
      });
    };
    const wait = async (t) => {
      const delta = t - performance.now();
      if (delta > 0) await new Promise((resolve) => setTimeout(resolve, delta));
    };
    let origin;
    for (let i = 0; i < frames; i++) {
      current = await read(i);
      try {
        origin ??= performance.now();
        await wait(origin + current.timestamp / 1000);
        // Skip missed deadlines. Never feed late frames as a catch-up burst.
        if (!callback || performance.now() - origin >= timeUs(i + 1) / 1000) continue;
        const next = callback;
        callback = undefined;
        next(performance.now(), {
          mediaTime: current.timestamp / 1_000_000,
          presentedFrames: i + 1,
        });
      } finally {
        current.close();
      }
    }
    await wait(origin + session.durationUs / 1000);
  };
}
export function playbackOptions(flags) {
  const selected = flags.filter((flag) => flag.startsWith("--model="));
  const model = selected[0]?.slice("--model=".length);
  check(
    new Set(flags).size === flags.length &&
      selected.length <= 1 &&
      (model === undefined || Object.hasOwn(comparisonModels, model)) &&
      flags.every((flag) => ["--paired", "--visible", "--models", ...selected].includes(flag)),
    "replay.arguments",
  );
  const visible = flags.includes("--visible");
  const paired = flags.includes("--paired");
  const models = flags.includes("--models");
  check(!(models && (paired || model)), "replay.conflicting_modes");
  return { visible, paired, models, model };
}

async function run() {
  const { visible, paired, models, model } = playbackOptions(process.argv.slice(4));
  const index = Number(process.argv[3] ?? 0);
  check(Number.isSafeInteger(index) && index >= 0, "replay.arguments");
  const manifest = await realpath(resolve(process.argv[2] ?? ""));
  const audit = fileURLToPath(new URL("../../../tools/check_sessions.py", import.meta.url));
  // A failed Python process can also exit with 1. Require the checker's
  // explicit coverage result and ensure the audited manifest did not change.
  const source = await readFile(manifest);
  const result = spawnSync("python", ["-B", audit, manifest], {
    encoding: "utf8",
    windowsHide: true,
  });
  check(result.status === 0 || result.status === 1, "replay.audit");
  const auditResult = JSON.parse(result.stdout);
  const sourceFrameRate = auditResult.development?.sourceFrameRate;
  check(
    auditResult.format === "signlab-session-audit/1" &&
      [20, 30].includes(sourceFrameRate) &&
      auditResult.development?.coverageMet === (result.status === 0) &&
      source.equals(await readFile(manifest)),
    "replay.audit",
  );
  const row = JSON.parse(source.toString("utf8")).sessions[index];
  const { sourceStartUs, durationUs, intervals, video } = row;
  check(row.split === "development" && /^[a-z0-9_-]+\.y4m$/.test(video), "replay.session");
  const session = {
    sourceStartUs,
    durationUs,
    sourceFrameRate,
    intervals: intervals.map(({ label, startUs, endUs }) => ({ label, startUs, endUs })),
  };
  const path = join(dirname(manifest), video);
  const audited = await stat(path, { bigint: true });
  async function checkSource() {
    // Opening a new file input per model must not quietly score a replaced recording.
    const current = await stat(path, { bigint: true });
    check(
      source.equals(await readFile(manifest)) &&
        Date.now() < Date.parse(row.approval.expiresAt) &&
        current.dev === audited.dev &&
        current.ino === audited.ino &&
        current.size === audited.size &&
        current.mtimeNs === audited.mtimeNs &&
        current.ctimeNs === audited.ctimeNs,
      "replay.changed",
    );
  }
  let browser, server;
  try {
    server = await startLocal({ port: 0, benchmark: true, profile: true });
    check(server.recognition && server.comparisons.length > 0, "replay.assets");
    const primary = model ?? server.comparisons[0];
    check(server.comparisons.includes(primary), "replay.model");
    check(
      !server.paths.some(
        (url) => url.startsWith("/models/candidate/") || url.endsWith("pose_landmarker_lite.task"),
      ),
      "replay.desktop.staging",
    );
    browser = await chromium.launch({ channel: "chromium", headless: !visible });
    const { context, traffic } = await createCheckedContext(browser, server, true);
    const page = await context.newPage();
    page.on("pageerror", () => traffic.errors++);
    const downloads = [];
    page.on("request", (request) => {
      if (request.url().endsWith(".onnx")) downloads.push(request.url());
    });
    async function prepare(modelId) {
      await page.goto(server.origin);
      await waitMode(page, "Recognition");
      await page.locator(".model-settings summary").click();
      const selector = page.getByRole("combobox", { name: "Model", exact: true });
      await selector.selectOption(modelId);
      check((await selector.inputValue()) === modelId, "replay.model");
      await checkSource();
      await page.evaluate(installPlayback);
      await page.locator('input[type="file"]').setInputFiles(path);
    }
    async function play(modelId, iteration) {
      if (iteration) await page.evaluate(() => window.__signlabBenchmark.repeat());
      await page.evaluate((input) => window.__signlabBenchmark.annotate(input), session);
      await start(page, iteration);
      await page.waitForFunction(() => window.__signlabBenchmark.ready);
      check(
        downloads.length === 1 &&
          downloads[0] === server.origin + "/comparison/" + modelId + ".onnx",
        "replay.desktop.model",
      );
      downloads.length = 0;
      await checkSource();
      const requests = traffic.requests;
      await context.setOffline(true);
      await page.evaluate((input) => window.playSession(input), session);
      await page.evaluate(() => window.__signlabBenchmark.drain());
      const score = await page.evaluate(() => window.__signlabBenchmark.score());
      await stop(page);
      const pass = aggregatePass(await page.evaluate(() => window.__signlabBenchmark.finish()));
      check(pass.timingMs.pose.max === 0, "replay.desktop.pose");
      await context.setOffline(false);
      check(
        !traffic.errors && !traffic.forbidden && traffic.requests === requests,
        "replay.isolation",
      );
      return { score, pass };
    }
    // Preserve the audited native rate. Interpolating historical input would
    // change the frame-count-based detector's clip boundaries.
    const runs = [];
    for (const modelId of models ? server.comparisons : [primary]) {
      await prepare(modelId);
      runs.push({
        modelId,
        modelSha256: comparisonModels[modelId].sha256,
        ...(await play(modelId, 0)),
      });
    }
    const repeated = paired ? await play(runs[0].modelId, 1) : undefined;
    await checkSource();
    await context.close();
    check(!traffic.errors && !traffic.forbidden, "replay.teardown");
    process.stdout.write(
      JSON.stringify({
        format: models ? "signlab-development-model-comparison/3" : "signlab-annotated/2",
        delegate: "CPU",
        tracking: "single-hand",
        sourceFrameRate,
        cameraTargetFps: 30,
        buildSha256: server.buildSha256,
        browser: "Chromium " + browser.version(),
        visible,
        requestedDelegate: "CPU",
        ...(models ? { runs } : runs[0]),
        ...(paired && { ...repeated, reference: runs[0].score, referencePass: runs[0].pass }),
      }) + "\n",
    );
  } finally {
    await browser?.close();
    await server?.close();
  }
}

if (import.meta.main)
  run().catch((error) => {
    if (error.message === "replay.conflicting_modes")
      console.error(
        "--models runs each model independently. Omit --model and --paired in this mode.",
      );
    else if (error.message === "replay.arguments")
      console.error(
        "Desktop playback supports --visible, --paired, --model=<desktop-id> and --models.",
      );
    else
      console.error(
        "Annotated playback failed. Check the development manifest, assets and media clock.",
      );
    process.exitCode = 1;
  });
