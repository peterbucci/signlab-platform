// Only invoked inside the isolated Compose test project. All epoch values come from fit().
import { chromium } from "playwright";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

const [root, chrome] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: chrome || undefined });
const page = await browser.newPage({ viewport: { width: 1320, height: 960 } });
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const next = async () => (await lines.next()).value;
const signal = async (name) => {
  console.log(name);
  assert.equal(await next(), "OK");
};
const errors = [];
page.on("pageerror", (e) => errors.push(e.name));
page.setDefaultTimeout(50000);
page.on("response", (r) => {
  if (r.status() >= 400)
    console.log("Studio HTTP", r.status(), new URL(r.url()).pathname.split("/").at(-1));
});
const btn = (name) => page.getByRole("button", { name, exact: true });
const title = (name) => page.getByRole("heading", { name, exact: true });
const shot = async (name) => {
  if (process.env.SIGNLAB_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.SIGNLAB_SCREENSHOTS, name + ".png"),
      fullPage: true,
    });
};
const api = async (path, body, code = 200, key = randomUUID()) => {
  const res = await page.request.fetch(root + "/monitor/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Sec-Fetch-Site": "same-origin", Origin: root, "Idempotency-Key": key },
    data: body,
  });
  assert.equal(res.status(), code, path + " returned " + res.status());
  return res.json();
};
const config = page.getByRole("combobox", { name: "Saved configuration" });
const select = async (n) => config.selectOption(String(n));
const submit = async (name = "Start training") => {
  const response = page.waitForEvent(
    "response",
    (r) => r.url().endsWith("/train") && r.request().method() === "POST",
  );
  await btn(name).click();
  const r = await response;
  assert.equal(r.status(), 202);
  const { schedule } = await r.json();
  return {
    schedule,
    body: r.request().postDataJSON(),
    key: r.request().headers()["idempotency-key"],
  };
};
const complete = async (path, count) => {
  for (let i = 0; i < 200; i++) {
    const { runs } = await api(path);
    if (runs.length === count && runs.every((r) => !["queued", "running"].includes(r.job.status)))
      return runs;
    if (i % 15 === 0)
      console.log(
        "Training status",
        runs.map((r) => [r.seed, r.job.status, r.attempts.length, r.attempts[0]?.epochs.length]),
      );
    await pause(1000);
  }
  throw Error("Training did not settle");
};
function compare(a, b) {
  assert.equal(a.seed, b.seed);
  assert.notEqual(a.job.run_id, b.job.run_id);
  const left = a.attempts[0].epochs,
    right = b.attempts[0].epochs;
  assert.equal(left.length, right.length);
  let delta = 0;
  for (let i = 0; i < left.length; i++)
    for (const key of ["epoch", "best", "accuracy", "val_accuracy", "loss", "val_loss"]) {
      delta = Math.max(delta, Math.abs(left[i][key] - right[i][key]));
    }
  assert.ok(delta <= 1e-6);
  for (const key of ["weights", "graph", "initial", "output_sha256", "order", "split"])
    assert.equal(a.result[key], b.result[key], key);
  console.log(
    "Reproduced seed",
    a.seed,
    "maximum epoch delta",
    delta,
    "matching weights",
    a.result.weights,
  );
}
try {
  await page.goto(root + "/#experiments");
  await page.getByLabel("Pairing code").fill(await next());
  await btn("Connect Studio").click();
  await title("Experiments").waitFor();
  await page.locator("#pick").waitFor();
  const items = await api("experiments");
  const branch = items.find((r) => r.name === "Model branch");
  const original = items.find((r) => r.name === "Desktop motion study");
  const base = "experiments/" + branch.id;
  const path = base + "/train";
  const originalPath = "experiments/" + original.id;
  const originalUrl = root + "/#experiments/" + original.experiment_id;
  const workspace = await api(base + "/model");
  const prior = workspace.history.at(-1);
  const outsider = await browser.newContext();
  assert.equal(
    (
      await outsider.request.get(root + "/monitor/" + path, {
        headers: { "Sec-Fetch-Site": "same-origin" },
      })
    ).status(),
    401,
  );
  await outsider.close();
  await page.goto(root + "/#experiments/" + branch.experiment_id + "/model");
  await page.getByRole("link", { name: "Open Train →" }).click();
  await select(1);
  await shot("29-train-ready");
  const invalid = {
    build: workspace.job,
    configuration_id: prior.id,
    ordinal: 1,
    sha256: prior.sha256,
  };
  await api(path, { ...invalid, seed: 99 }, 409);
  await api(path, { ...invalid, sha256: "0".repeat(64) }, 409);
  await api(originalPath + "/train", invalid, 409);
  const start = await submit();
  assert.equal((await api(path, start.body, 202, start.key)).schedule, start.schedule);
  assert.equal((await api(path)).runs.length, 3);
  await title("Recent runs · 3").waitFor();
  await shot("30-train-queue");
  await signal("CRASH");
  await title("Epoch 4 of 12").waitFor();
  await shot("31-train-running");
  await page.context().setOffline(true);
  await page.getByText(/Connection lost. Showing the last confirmed values/).waitFor();
  await shot("32-train-offline");
  await page.context().setOffline(false);
  await page.reload();
  await title("Epoch 4 of 12").waitFor();
  await signal("START");
  const first = await complete(path, 3);
  assert.ok(
    first.every((r) => r.model_id && r.result && r.job.status === "succeeded"),
    JSON.stringify(first.map((r) => r.attempts.map((a) => [a.outcome, a.epochs.length]))),
  );
  const dense = first.find((r) => r.seed === 42);
  assert.deepEqual(
    dense.attempts.map((a) => a.outcome),
    ["succeeded", "expired"],
  );
  assert.equal(dense.attempts[1].epochs.length, 4);
  assert.notEqual(dense.result.initial, first.find((r) => r.seed === 43).result.initial);
  await signal("RESTART");
  // Reload immediately while the API is starting. Only GETs may be retried.
  let writes = 0;
  const countWrite = (r) => {
    if (r.method() === "POST") writes++;
  };
  page.on("request", countWrite);
  await page.reload();
  await title("Checkpoint registered").waitFor();
  page.off("request", countWrite);
  assert.equal(writes, 0);
  assert.equal((await api(path)).runs.length, 3);
  await page.getByText("Checkpoint and run lineage", { exact: true }).click();
  await shot("33-train-checkpoint");
  await page.getByText("Checkpoint and run lineage", { exact: true }).click();
  await page.locator(".fit-report details").first().locator("summary").click();
  await shot("34-train-epochs");
  await select(1);
  await submit("Repeat seed 42");
  const repeat = (await complete(path, 4))[0];
  compare(dense, repeat);
  await page.reload();
  await title("Checkpoint registered").waitFor();
  await select(5);
  await submit();
  const gru = (await complete(path, 5))[0];
  assert.equal(gru.architecture, "gru-v1");
  assert.equal(gru.seed, 7);
  assert.ok(gru.model_id);
  await page.reload();
  await title("Checkpoint registered").waitFor();
  await shot("35-train-gru");
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 390) await shot("36-train-mobile");
  }
  await page.setViewportSize({ width: 1320, height: 960 });
  await signal("STOP");
  await select(2);
  await submit();
  await signal("CANCEL");
  await title("Epoch 4 of 12").waitFor();
  await btn("Cancel job").click();
  await btn("Confirm cancellation").click();
  await page.getByText(/Cancelled. No checkpoint/).waitFor();
  await shot("37-train-cancel");
  await submit();
  await signal("MISSING");
  const runs = await complete(path, 7);
  assert.deepEqual(
    runs.slice(0, 2).map((r) => [r.job.status, r.model_id]),
    [
      ["failed", null],
      ["cancelled", null],
    ],
  );
  assert.equal(
    runs.find((r) => r.job.run_id === dense.job.run_id).result.checkpoint,
    dense.result.checkpoint,
  );
  assert.equal(new Set(runs.map((r) => r.processed_id)).size, 1);
  await page.reload();
  await page.getByText(/Training stopped. Check/).waitFor();
  await shot("38-train-failure");
  await signal("START");
  // The original is now historical v1. Explicitly return to the only approved compatible recipe.
  await page.goto(originalUrl + "/prepare");
  const plan = page.getByRole("combobox", { name: "Ordered plan" });
  await plan.selectOption(
    await plan.getByRole("option", { name: /Corrected desktop/ }).getAttribute("value"),
  );
  await btn("Save plan and preview").click();
  await btn("Build features").click();
  await title("Verified cache hit").waitFor();
  const rebuilt = await api(originalPath + "/model");
  assert.equal(rebuilt.binding.processed_id, dense.processed_id);
  assert.notEqual(rebuilt.job, dense.build);
  const rerun = await api(
    originalPath + "/train",
    { ...invalid, build: rebuilt.job, seed: 42 },
    202,
  );
  const last = (await complete(originalPath + "/train", 1))[0];
  assert.equal(last.schedule, rerun.schedule);
  compare(dense, last);
  assert.deepEqual(errors, []);
  console.log(
    "Training lineage",
    JSON.stringify({
      processed: dense.processed_id,
      sha256: dense.result.output_sha256,
      source: dense.source,
      split: dense.split,
      plan: dense.plan,
      order: dense.result.order,
      config: dense.configuration_sha256,
      streams: dense.stream_ids.length,
      code: dense.result.runtime.code,
    }),
  );
  console.log(
    "Training evidence",
    JSON.stringify(
      [...runs, last].map((r) => ({
        run: r.job.run_id,
        job: r.job.job_id,
        seed: r.seed,
        arch: r.architecture,
        status: r.job.status,
        model: r.model_id,
        hash: r.result?.checkpoint,
        attempts: r.attempts.length,
        epochs: r.attempts[0].epochs.length,
        selected: r.attempts[0].epochs.at(-1)?.best,
        ms: r.result?.training_ms,
        error: r.result?.reload_error,
      })),
    ),
  );
  console.log("Dense epoch evidence", JSON.stringify(dense.attempts[0].epochs));
} catch (e) {
  console.log(
    "Last screen",
    (
      await page
        .locator("main.research")
        .innerText({ timeout: 2500 })
        .catch(() => "")
    ).slice(0, 1270),
  );
  throw e;
} finally {
  await browser.close();
  process.stdin.destroy();
}
