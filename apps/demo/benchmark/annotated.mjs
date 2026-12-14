import { spawnSync } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { check, createCheckedContext, start, stop, waitMode } from "../browser/checks.mjs";
import catalog from "../resources/comparison-models-v1.json" with { type: "json" };
import { budgets } from "../scripts/assets.mjs";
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
    const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer()).indexOf(10) + 1;
    const step = 460806;
    const frames = session.durationUs / 50000;
    if (!header || file.size !== header + frames * step || !callback)
      throw new Error("replay.source");
    const read = async (i) => {
      const offset = header + i * step + 6;
      return new VideoFrame(await file.slice(offset, offset + step - 6).arrayBuffer(), {
        format: "I420",
        codedWidth: 640,
        codedHeight: 480,
        timestamp: i * 50000,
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
        await wait(origin + 50 * i);
        // Skip missed deadlines. Never feed late frames as a catch-up burst.
        if (!callback || performance.now() - origin >= 50 * (i + 1)) continue;
        const next = callback;
        callback = undefined;
        next(performance.now(), { mediaTime: i / 20, presentedFrames: i + 1 });
      } finally {
        current.close();
      }
    }
    await wait(origin + session.durationUs / 1000);
  };
}
async function run() {
  const manifest = await realpath(resolve(process.argv[2] ?? ""));
  const index = Number(process.argv[3] ?? 0);
  check(Number.isSafeInteger(index) && index >= 0 && process.argv.length <= 8, "replay.arguments");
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
  check(
    auditResult.format === "signlab-session-audit/1" &&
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
    intervals: intervals.map(({ label, startUs, endUs }) => ({ label, startUs, endUs })),
  };
  const flags = process.argv.slice(4);
  check(
    new Set(flags).size === flags.length &&
      flags.every((flag) =>
        ["--hand-only", "--gpu", "--paired", "--visible", "--models"].includes(flag),
      ),
    "replay.arguments",
  );
  const handOnly = flags.includes("--hand-only");
  const gpu = flags.includes("--gpu");
  const visible = flags.includes("--visible");
  const paired = flags.includes("--paired");
  const models = flags.includes("--models");
  check(!(models && paired), "replay.conflicting_modes");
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
    server = await startLocal({ port: 0, benchmark: true, profile: true, handOnly });
    check(server.recognition, "replay.assets");
    check(!models || server.comparisons.length > 0, "replay.no_alternatives");
    browser = await chromium.launch({ channel: "chromium", headless: !visible });
    const { context, traffic } = await createCheckedContext(browser, server, true);
    const page = await context.newPage();
    page.on("pageerror", () => traffic.errors++);
    async function prepare(modelId) {
      if (modelId === "tcn") await page.goto(server.origin);
      else await page.reload();
      await waitMode(page, "Recognition");
      if (models) {
        const selector = page.getByRole("combobox", { name: "Model", exact: true });
        await selector.selectOption(modelId);
        check((await selector.inputValue()) === modelId, "replay.model");
      }
      await checkSource();
      await page.evaluate(installPlayback);
      await page.locator('input[type="file"]').setInputFiles(path);
    }
    async function play(iteration) {
      if (iteration) await page.evaluate(() => window.__signlabBenchmark.repeat());
      await page.evaluate((input) => window.__signlabBenchmark.annotate(input), session);
      // Starting a second camera session creates new workers. Require a fresh acknowledgment.
      if (gpu)
        await page.evaluate(() => {
          window.__signlabBenchmarkGpu = "requested";
        });
      await start(page, iteration);
      await page.waitForFunction(() => window.__signlabBenchmark.ready);
      if (gpu)
        check(await page.evaluate(() => window.__signlabBenchmarkGpu === "webgl2"), "replay.gpu");
      const requests = traffic.requests;
      await context.setOffline(true);
      await page.evaluate((input) => window.playSession(input), session);
      await page.evaluate(() => window.__signlabBenchmark.drain());
      const score = await page.evaluate(() => window.__signlabBenchmark.score());
      await stop(page);
      const pass = aggregatePass(await page.evaluate(() => window.__signlabBenchmark.finish()));
      await context.setOffline(false);
      check(
        !traffic.errors && !traffic.forbidden && traffic.requests === requests,
        "replay.isolation",
      );
      return { score, pass };
    }
    // Replay the same 20 Hz media timestamps for every profile. A desktop
    // camera targets 30 FPS, but synthesizing samples would change its inputs.
    const tracking = handOnly ? "hands" : "hands-and-pose";
    const runs = [];
    for (const modelId of models ? ["tcn", ...server.comparisons] : ["tcn"]) {
      await prepare(modelId);
      const first = await play(0);
      const desktop = modelId === "desktop-dense";
      if (desktop) check(first.pass.timingMs.pose.max === 0, "replay.desktop.pose");
      runs.push({
        modelId,
        sha256: modelId === "tcn" ? budgets.candidateBundle.modelSha256 : catalog[modelId].sha256,
        profile: desktop ? "desktop-459" : "popsign",
        tracking: desktop ? "single-hand" : tracking,
        cameraTargetFps: desktop ? 30 : 20,
        ...first,
      });
    }
    const { score, pass } = paired ? await play(1) : runs[0];
    await checkSource();
    await context.close();
    check(!traffic.errors && !traffic.forbidden, "replay.teardown");
    process.stdout.write(
      JSON.stringify({
        format: models ? "signlab-development-model-comparison/2" : "signlab-annotated/1",
        delegate: gpu ? "unverified" : "CPU",
        tracking: models ? "per-model" : tracking,
        buildSha256: server.buildSha256,
        browser: "Chromium " + browser.version(),
        visible,
        requestedDelegate: gpu ? "GPU" : "CPU",
        manifestSha256: budgets.candidateBundle.manifestSha256,
        ...(models ? { sourceFrameRate: 20, runs } : { score, pass }),
        ...(paired && { reference: runs[0].score, referencePass: runs[0].pass }),
      }) + "\n",
    );
  } finally {
    await browser?.close();
    await server?.close();
  }
}

run().catch((error) => {
  if (error.message === "replay.conflicting_modes")
    console.error("Choose either --models for independent model runs or --paired for two passes.");
  else if (error.message === "replay.no_alternatives")
    console.error("The --models option needs at least one compatible local comparison model.");
  else
    console.error(
      "Annotated playback failed. Check the development manifest, assets and media clock.",
    );
  process.exitCode = 1;
});
