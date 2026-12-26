// Only invoked inside the isolated synthetic PostgreSQL rehearsal.
import { reviewModel } from "./model.mjs";
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const [root, chrome] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: chrome || undefined });
const page = await browser.newPage({ viewport: { width: 1320, height: 960 } });
const out = process.env.SIGNLAB_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.name));
page.on("response", (r) => {
  if (r.status() >= 400 && r.status() !== 401)
    console.log("HTTP", r.status(), new URL(r.url()).pathname.split("/").slice(0, 3).join("/"));
});
page.setDefaultTimeout(45000);
const btn = (name) => page.getByRole("button", { name, exact: true });
const title = (name) => page.getByRole("heading", { name, exact: true });
const click = async (name) => btn(name).click();
const nav = async (name) => page.getByRole("link", { name, exact: true }).click();
const shot = async (name) => {
  if (out) await page.screenshot({ path: join(out, name + ".png"), fullPage: true });
};
const api = async (path, body, code = 200) => {
  const response = await page.request.fetch(root + "/monitor/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Sec-Fetch-Site": "same-origin", Origin: root, "Idempotency-Key": randomUUID() },
    data: body,
  });
  assert.equal(response.status(), code);
  return response.json();
};
let posts = 0,
  submitted = 0;
page.on("request", (r) => {
  if (r.url().endsWith("/prepare") && r.method() === "POST") submitted++;
  if (r.url().endsWith("/extract")) posts++;
});
try {
  for (const path of ["experiments", "datasets"]) {
    const denied = await page.request.get(root + "/monitor/" + path, {
      headers: { "Sec-Fetch-Site": "same-origin" },
    });
    assert.equal(denied.status(), 401);
  }

  await page.goto(root + "/#datasets");
  await page.getByLabel("Pairing code").fill(readFileSync(0, "utf8").trim());
  await click("Connect Studio");
  await page.locator(".list-row").filter({ hasText: "Awaiting review" }).click();
  await click("Register raw version");
  await title("Registered versions · 3").waitFor();
  const source = (await api("datasets")).find((s) => s.train);
  assert.equal(source.train, 16);
  await nav("Experiments");
  await click("New experiment");
  await page.getByLabel("Experiment name").fill("Desktop motion study");
  await click("Create experiment");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Desktop motion study" })
    .waitFor();
  const original = page.url();
  await page.getByRole("combobox", { name: "Dataset version" }).selectOption(source.id);
  await click("Save and continue");
  await btn("Register landmarks").waitFor();
  await shot("10-development-set");
  const run = async (name, mode) => {
    await click(name);
    await page
      .locator(
        name === "Run preview" ? '.preview-progress[data-status="queued"]' : ".job-state.queued",
      )
      .waitFor();
    console.log(mode);
  };
  await run("Register landmarks", "ONE");
  await title("Hands · 21 streams").waitFor();
  const revision = (await api("experiments")).find((r) => r.version_id === source.id);
  const path = "experiments/" + revision.id + "/prepare";
  const history = () => api(path);
  const stage = async () => (await api("experiments")).find((r) => r.id === revision.id).preparing;
  await shot("11-extracted");
  await nav("Continue to Prepare →");
  await btn("Build features").waitFor();
  await page.getByRole("button", { name: /Preview transformations/ }).click();
  const plan = page.getByRole("combobox", { name: "Feature plan" });
  const sample = page.getByRole("combobox", { name: "Sign example" });
  assert.equal(await sample.locator("option:checked").innerText(), "Hello · Clip 1 · 20 frames");
  const choose = async (pattern) =>
    plan.selectOption(await plan.getByRole("option", { name: pattern }).getAttribute("value"));
  await sample.selectOption("20");
  assert.ok(await btn("Run preview").isDisabled());
  assert.ok(await btn("Build features").isEnabled());
  await sample.selectOption("0");
  await choose(/^B$/);
  await title("Check inputs").waitFor();
  await choose(/Corrected desktop/);
  await run("Run preview", "ONE");
  await btn("Preview again").waitFor();
  assert.equal(await page.locator(".preview-summary tbody tr").count(), 7);
  await page
    .locator(".build-summary")
    .getByText("15 training · 5 validation · 1 excluded")
    .waitFor();
  await shot("12-preview");
  const preview = (await history())[0];
  assert.equal((await api("experiments/" + revision.id + "/model")).binding, null);
  assert.equal(await stage(), "previewed");
  const data = {
    action: "build",
    batch: revision.job.id,
    sample: 0,
    preview: preview.job.job_id,
    plan: preview.recipe,
  };
  await api(
    path,
    { ...data, plan: { ...data.plan, groups: [{ ...data.plan.groups[0], kind: "desktop-v1" }] } },
    409,
  );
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
  await run("Build features", "PAUSE");
  const progress = page.getByText("2 / 21", { exact: true }).first();
  await progress.waitFor();
  await page.reload();
  await progress.waitFor();
  await shot("13-building");
  console.log("RESTART");
  await title("Dataset prepared").waitFor();
  await page.reload();
  await title("Dataset prepared").waitFor();
  const originalBatch = (await history())[0];
  assert.equal(await stage(), "registered");
  assert.ok(
    originalBatch.available &&
      originalBatch.processed_id &&
      !originalBatch.summary.output.cache_hit,
  );
  await click("Experiment actions");
  await click("Data lineage");
  const lineage = page.getByRole("dialog", { name: "Data lineage" });
  await lineage.getByRole("heading", { name: "Feature lineage" }).waitFor();
  await shot("14-registered");
  await lineage.getByRole("button", { name: "Close" }).click();
  await run("Repeat build", "ONE");
  await title("Dataset prepared").waitFor();
  const hit = (await history())[0];
  assert.equal(hit.processed_id, originalBatch.processed_id);
  assert.equal(hit.summary.output.sha256, originalBatch.summary.output.sha256);
  assert.ok(hit.summary.output.cache_hit);
  await shot("15-reuse");
  const rejectHistorical = await reviewModel({
    page,
    api,
    nav,
    btn,
    click,
    shot,
    title,
    revision,
    original,
    hit,
  });
  await choose(/Historical live/);
  await run("Build features", "CANCEL");
  await progress.waitFor();
  await click("Cancel job");
  await click("Confirm cancellation");
  await btn("Retry build").waitFor();
  await shot("16-cancelled-build");
  await run("Retry build", "FAIL");
  await page.locator(".job-state.failed").waitFor();
  await btn("Retry build").waitFor();
  const afterFailure = await history();
  assert.deepEqual(
    afterFailure.slice(0, 2).map((r) => [r.job.status, r.processed_id]),
    [
      ["failed", null],
      ["cancelled", null],
    ],
  );
  assert.equal(afterFailure.find((r) => r.processed_id).processed_id, hit.processed_id);
  assert.ok(afterFailure.find((r) => r.processed_id).available);
  await shot("17-failed-build");
  await run("Retry build", "RESUME");
  await title("Dataset prepared").waitFor();
  const changed = (await history())[0];
  assert.equal(changed.parent, null);
  assert.equal(changed.sample, null);
  assert.notEqual(originalBatch.processed_id, changed.processed_id);
  assert.notEqual(originalBatch.digest, changed.digest);
  assert.notEqual(originalBatch.summary.output.sha256, changed.summary.output.sha256);
  assert.equal(originalBatch.summary.pins.split, changed.summary.pins.split);
  assert.equal((await api("datasets")).find((s) => s.id === source.id).features.length, 2);
  await shot("18-historical-plan");
  await rejectHistorical();
  await page.goto(original);
  await nav("Continue to Extract →");
  await title("Hands · 21 streams").waitFor();
  await page.getByRole("button", { name: "Experiment actions", exact: true }).click();
  await click("Duplicate");
  await click("Create copy");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Desktop motion study copy" })
    .waitFor();
  await nav("Continue to Extract →");
  await nav("Continue to Prepare →");
  await title("Dataset prepared").waitFor();
  await page.reload();
  await title("Dataset prepared").waitFor();
  await shot("19-inherited");
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 390) await shot("20-mobile-prepare");
  }
  assert.equal(posts, 1);
  assert.equal(submitted, 6);
  assert.deepEqual(errors, []);
  console.log(
    "Verified generated evidence",
    JSON.stringify({
      source: source.id,
      extraction: revision.job.id,
      versions: [originalBatch, hit, changed].map((r) => ({
        id: r.processed_id,
        plan: r.digest,
        split: r.summary.pins.split,
        output: r.summary.output,
      })),
    }),
  );
  console.log(
    "Prepare browser passed with preview, reload, API restart, cache hit, cancellation, interrupted write, retry, plan change, compatible copy, access and mobile checks.",
  );
} catch (error) {
  console.log(
    "Last screen",
    (
      await page
        .locator("main.research")
        .innerText({ timeout: 3000 })
        .catch(() => "")
    ).slice(-1450),
  );
  throw error;
} finally {
  await browser.close();
}
