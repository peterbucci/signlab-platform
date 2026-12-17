// Exercise the live page and both workers without a camera, downloads or private checkpoints.
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

import { sweep } from "../benchmark/synthetic.mjs";
import { comparisonModels, sha256 } from "../scripts/assets.mjs";
import { staticFiles } from "../scripts/checkRelease.mjs";
import { syntheticCandidate } from "../scripts/experimentalFixture.mjs";
import { buildSnapshot } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

// Synthetic ONNX, IR 9 / opset 17. Identity(scores) -> probabilities[1,5],
// input[1,30,126] unused. Give each graph a distinct, deterministic winning class.
function model(index) {
  const scores = Buffer.alloc(20);
  scores.writeFloatLE(1, index * 4);
  return Buffer.concat([
    Buffer.from(
      "08093a90010a210a0673636f726573120d70726f626162696c697469657322084964656e74697479" +
        "1207666978747572652a240801080510012214",
      "hex",
    ),
    scores,
    Buffer.from(
      "420673636f7265735a1b0a05696e70757412120a100801120c0a0208010a02081e0a02087e621f0a" +
        "0d70726f626162696c6974696573120e0a0c080112080a0208010a02080542040a001011",
      "hex",
    ),
  ]);
}

const candidate = model(4);
const candidatePath = "/comparison/experimental.onnx";
const ids = Object.keys(comparisonModels);
const originals = ids.map((_, i) => model(i));

// Substitute only the historical catalog and the hand task in this disposable test build.
// The worker still checks the transferred bytes and runs the real ONNX WASM backend.
function fixtures() {
  return {
    name: "synthetic-live-assets",
    enforce: "pre",
    load(id) {
      if (id.endsWith("/resources/comparison-models-v1.json")) {
        const catalog = structuredClone(comparisonModels);
        ids.forEach((id, i) => {
          catalog[id].bytes = originals[i].length;
          catalog[id].sha256 = sha256(originals[i]);
        });
        return JSON.stringify(catalog);
      }
      if (id.endsWith("/landmarks/landmarkModelAssets.ts"))
        return `export async function loadLandmarkModelAssets() {
          return { handModelBuffer: new ArrayBuffer(1), poseModelBuffer: new ArrayBuffer(0) };
        }`;
      if (id.endsWith("/landmarks/mediapipeRuntime.ts"))
        return `import { absentBodyAnchors } from "./protocol";
          export async function createMediaPipeDetector() {
            return { infer: () => ({ hands: [], bodyAnchors: absentBodyAnchors() }), close() {} };
          }`;
    },
  };
}

async function prepare() {
  let cleanup;
  try {
    const options = await syntheticCandidate({ after: (fn) => (cleanup = fn) }, candidate);
    const files = await buildSnapshot(
      (config) =>
        build({
          ...config,
          plugins: [...config.plugins, fixtures()],
          worker: { plugins: () => [fixtures()] },
        }),
      true,
      false,
      false,
      ids,
      options,
    );
    check(files.get(candidatePath)?.equals(candidate), "demo.experimental.staging");
    ids.forEach((id, i) => files.set("/comparison/" + id + ".onnx", originals[i]));
    const release = await staticFiles(fileURLToPath(new URL("../dist/", import.meta.url)));
    for (const bytes of release.values()) {
      for (const token of [
        candidate,
        candidatePath,
        options.candidateSha256,
        sha256(candidate).slice(7),
      ])
        check(!bytes.includes(token), "demo.experimental.release");
    }
    return { origin: "http://127.0.0.1", paths: [], files, close: () => files.clear() };
  } finally {
    await cleanup?.();
  }
}

function observeWorkers() {
  const probe = { workers: 0, frames: 0 };
  window.__probe = probe;
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      probe.workers++;
      this.addEventListener("message", ({ data }) => {
        if (data.type !== "frame") return;
        data.relativeTimestampUs = Math.round((probe.frames++ * 1_000_000) / 30);
        data.taskTimestampMs = Math.floor(data.relativeTimestampUs / 1000);
        if (probe.sweep?.length) data.hands = probe.sweep.shift();
      });
    }
    terminate() {
      probe.workers--;
      super.terminate();
    }
  };
}

async function exercise({ page, server, traffic, step }) {
  const context = page.context();
  await context.setOffline(true);
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".wasm": "application/wasm",
  };
  let downloads = 0;
  let fault;
  // Serve the exact snapshot from memory. The shared route rejects every fallback.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = server.files.get(path);
    if (
      !body ||
      url.origin !== server.origin ||
      url.search ||
      request.method() !== "GET" ||
      request.postDataBuffer()
    )
      return route.fallback();
    traffic.requests++;
    if (path === candidatePath) {
      downloads++;
      if (fault === "missing") return route.fulfill({ status: 404 });
      if (fault === "swapped") return route.fulfill({ body: originals[0] });
    }
    return route.fulfill({ body, contentType: types[extname(path)] ?? "application/octet-stream" });
  });
  await page.addInitScript(observeWorkers);
  await page.goto(server.origin + "/index.html");
  await waitMode(page, "Recognition");
  await page.locator(".model-settings summary").click();
  const selector = page.getByRole("combobox", { name: "Model", exact: true });
  const experimental = page.getByRole("checkbox", {
    name: /Dense \+ Attention v2 \(experimental\)/i,
  });
  const all = page.getByRole("checkbox", { name: "Compare all original models" });
  const group = page.getByRole("group", { name: "Same gesture comparison" });
  check(
    (await selector.inputValue()) === ids[0] && !(await experimental.isChecked()) && !downloads,
    "demo.experimental.default",
  );

  async function disposed() {
    await page.waitForFunction(
      () =>
        window.__probe.workers === 0 &&
        window.__camera.tracks.every((track) => track.readyState === "ended"),
    );
  }
  async function recognize(primary, labels = []) {
    const before = downloads;
    await start(page, await page.evaluate(() => window.__camera.calls));
    await page.waitForFunction(
      () => Number(document.querySelector('[data-testid="processed-frames"]')?.textContent) > 0,
    );
    check(await experimental.isDisabled(), "demo.experimental.lock");
    const requests = traffic.requests;
    await page.evaluate((hands) => (window.__probe.sweep = hands), sweep);
    await page.locator(".prediction meter").waitFor();
    check(
      (await page.locator(".prediction strong").innerText()) === primary,
      "demo.experimental.primary",
    );
    check(
      (await group.locator("b").allTextContents()).join() === labels.join(),
      "demo.experimental.rows",
    );
    check(downloads === before + Number(labels.length > 0), "demo.experimental.download");
    check(requests === traffic.requests, "demo.experimental.network");
    await stop(page);
    await disposed();
  }

  step("original only");
  await recognize("Hello");
  step("experimental comparison alongside all originals");
  await selector.selectOption(ids[1]);
  await all.check();
  await experimental.check();
  await recognize("No", ["No", "Hello", "Please", "Yes"]);
  step("switch back to the selected original");
  await experimental.uncheck();
  await all.uncheck();
  await recognize("No");

  for (const failure of ["missing", "swapped"]) {
    step(failure + " experimental asset and explicit rollback");
    fault = failure;
    const before = downloads;
    await experimental.check();
    await page.getByRole("button", { name: "Start camera", exact: true }).click();
    const rollback = page.getByRole("button", { name: "Use original models" });
    await rollback.waitFor();
    await disposed();
    check(
      downloads === before + 1 && !(await page.locator(".prediction meter").count()),
      "demo.experimental.refused",
    );
    await rollback.click();
    check(!(await experimental.isChecked()), "demo.experimental.rollback");
    await recognize("No");
  }
}

await run("experimental model opt-in and rollback", prepare, exercise, "chromium");
