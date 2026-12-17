// Local-only bridge to the paired worker. Never add diagnostics to the staged files.
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { chromium } from "playwright";
import { build } from "vite";

import { comparisonModels, loadComparisons, sha256 } from "../scripts/assets.mjs";
import { buildSnapshot } from "../scripts/local.mjs";
import { expected, sweep } from "./synthetic.mjs";

const limit = 64 * 1024 * 1024;
const defaultModels = fileURLToPath(new URL("../../../artifacts/comparison/", import.meta.url));

export async function privateDestination(output) {
  if (!output || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.json$/.test(basename(output))) {
    throw new Error("Expected a private JSON file");
  }
  const parent = await realpath(dirname(output));
  for (let dir = parent; ; dir = dirname(dir)) {
    try {
      await lstat(join(dir, ".git"));
      throw new Error("Output inside a checkout");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (dir === dirname(dir)) break;
  }
  return join(parent, basename(output));
}

// Repeat the known desktop sweep to test accounting. The cue names are artificial.
const models = Object.keys(expected);
const predictions = models.map((modelId) => ({
  modelId,
  label: expected[modelId].label.toLowerCase(),
  score: expected[modelId].score,
  reason: "accepted_target",
}));

export function syntheticAttempt(number, cue, count = 1) {
  const first = number * 100;
  const frames = [];
  const clips = [];
  for (let i = 0; i < count; i++) {
    const start = first + i * 20;
    for (const [j, hands] of sweep.slice(13).entries()) {
      const seq = start + j * 2;
      frames.push({
        seq,
        timeUs: seq * 33000,
        gapUs: frames.length ? 66000 : null,
        xyz: hands[0].imageLandmarks.flatMap(({ x, y, z }) => [x, y, z]),
        motion: 0.01,
        state: "recording",
        retained: true,
        cooldown: false,
        markers: [],
      });
    }
    clips.push({
      first: start,
      last: start + 18,
      finalized: start + 18,
      count: 10,
      status: "presented",
      inPrompt: true,
      predictions,
    });
  }
  return {
    number,
    cue,
    first,
    last: first + 49,
    frames,
    clips,
    truncated: false,
    issues: [],
  };
}

async function prepare(browser, comparisonRoot) {
  const models = await loadComparisons(comparisonRoot);
  if (models.size !== Object.keys(comparisonModels).length) throw new Error("Missing originals");
  const files = await buildSnapshot(
    (options) =>
      build({
        ...options,
        plugins: [
          ...options.plugins,
          {
            name: "paired-replay-entry",
            transformIndexHtml: {
              order: "pre",
              handler: (html) => html.replace("/src/main.tsx", "/benchmark/pairedReplayPage.mjs"),
            },
          },
        ],
      }),
    true,
    false,
    false,
    [...models.keys()],
  );
  for (const [id, bytes] of models) files.set("/comparison/" + id + ".onnx", bytes);

  // Fulfill only known assets from memory. No listener, task downloads or camera.
  const origin = "http://127.0.0.1";
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  let rejected = false;
  await context.routeWebSocket("**/*", (socket) => {
    rejected = true;
    return socket.close();
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = files.get(url.pathname);
    if (!body || request.method() !== "GET" || url.origin !== origin || url.search) {
      rejected = true;
      return route.abort();
    }
    const types = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".mjs": "text/javascript",
      ".wasm": "application/wasm",
    };
    return route.fulfill({
      body,
      contentType: types[extname(url.pathname)] ?? "application/octet-stream",
    });
  });
  const page = await context.newPage();
  await page.goto(origin + "/index.html");
  await page.evaluate(() => window.preparePairedReplay());
  files.clear();
  return async (raw) => {
    const synthetic = raw === null;
    if (synthetic) {
      const cues = ["hello", "thank_you", "no", "please", "yes", "idle", "movement"];
      const attempts = cues.map((cue, i) => syntheticAttempt(i + 1, cue));
      raw = Buffer.from(await page.evaluate((rows) => window.exportPairedFixture(rows), attempts));
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const result = await page.evaluate((source) => window.runPairedReplay(source), text);
    if (rejected) throw new Error("Unexpected request");
    return {
      ...JSON.parse(result),
      purpose: synthetic ? "synthetic" : "development",
      diagnostic_sha256: sha256(raw).slice("sha256:".length),
    };
  };
}

async function main() {
  let browser;
  let stage = "arguments";
  try {
    const { values } = parseArgs({
      options: {
        development: { type: "string" },
        synthetic: { type: "boolean" },
        output: { type: "string" },
        "comparison-root": { type: "string" },
      },
    });
    const output = await privateDestination(values.output);
    const source = values.development;
    if (Boolean(source) === Boolean(values.synthetic)) throw new Error();
    if (source) {
      const info = await lstat(source);
      if (!info.isFile() || info.size > limit) throw new Error();
    }
    stage = "verified original model setup";
    browser = await chromium.launch();
    const replay = await prepare(
      browser,
      resolve(values["comparison-root"] ?? process.env.SIGNLAB_COMPARISON_ROOT ?? defaultModels),
    );
    stage = "offline diagnostic validation and prediction parity";
    const raw = source ? await readFile(source) : null;
    if (raw && raw.length > limit) throw new Error();
    const report = await replay(raw);
    stage = "writing new private JSON";
    const payload = JSON.stringify(report) + "\n";
    if (Buffer.byteLength(payload) > limit) throw new Error();
    await writeFile(output, payload, { flag: "wx", mode: 0o600 });
    console.log("Verified original replay. Keep the paired input private.");
  } catch {
    // Playwright and native errors may contain paths, coordinates or participant data.
    console.error(
      "Paired replay failed during " +
        stage +
        ". Choose --synthetic or --development=<approved diagnostic> and pass --output=<new private JSON> with all three original models.",
    );
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
