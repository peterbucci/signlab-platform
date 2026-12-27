// Only invoked inside the isolated synthetic PostgreSQL rehearsal.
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
page.setDefaultTimeout(18000);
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
let posts = 0;
page.on("request", (r) => {
  if (r.url().endsWith("/extract")) posts++;
});
try {
  for (const path of ["experiments", "datasets"]) {
    const denied = await page.request.get(root + "/monitor/" + path, {
      headers: { "Sec-Fetch-Site": "same-origin" },
    });
    assert.equal(denied.status(), 401);
  }
  await page.goto(root + "/#experiments");
  await page.getByLabel("Pairing code").fill(readFileSync(0, "utf8").trim());
  await click("Connect Studio");
  await click("New experiment");
  await page.getByLabel("Experiment name").fill("Hand motion baseline");
  await shot("01-new-experiment");
  await click("Create experiment");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Hand motion baseline" })
    .waitFor();
  const original = page.url();
  await title("Select a dataset").waitFor();
  // Draft versions and pending sources both carry null IDs. Never join the two.
  await nav("Experiments");
  await page
    .locator(".item.selected")
    .getByText(/Choose a dataset/)
    .waitFor();
  await nav("Datasets");
  await page.locator(".list-row").filter({ hasText: "Raw hands" }).click();
  await btn("Register raw version").waitFor();
  await shot("02-source-review");
  await click("Register raw version");
  await title("Registered versions · 1").waitFor();
  await page.locator(".list-row").filter({ hasText: "Video" }).click();
  await click("Register video version");
  await title("Registered versions · 2").waitFor();
  const sources = await api("datasets");
  assert.equal(sources.length, 2);
  assert.ok(
    !/\.mp4|\.npy|signer_id|session_id|relative_path|\/results/.test(JSON.stringify(sources)),
  );
  const raw = sources.find((s) => s.route === "raw"),
    video = sources.find((s) => s.route === "video");
  for (const s of sources) {
    assert.equal(s.eligible, 8);
    assert.equal(s.duplicates, 1);
    assert.equal(s.features.length, 0);
    assert.equal((await api("datasets", { digest: s.digest })).id, s.id);
  }
  assert.equal((await api("datasets")).length, 2);
  await api(
    "experiments",
    { experiment_id: randomUUID(), name: "Invalid", streams: ["pose"], version_id: raw.id },
    409,
  );
  await page.goto(original);
  const dataset = page.getByRole("combobox", { name: "Dataset version" });
  await dataset.selectOption(raw.id);
  assert.equal(await dataset.locator("option").count(), 3);
  await click("Save and continue");
  await page.getByLabel("Hands", { exact: true }).waitFor();
  assert.ok(await page.getByLabel("Pose", { exact: true }).isDisabled());
  await btn("Register landmarks").waitFor();
  await shot("03-configuration");
  await click("Register landmarks");
  await page.locator(".job-state.queued").waitFor();
  const queued = (await api("experiments"))[0];
  assert.equal((await api("experiments/" + queued.id + "/extract", {}, 202)).job_id, queued.job.id);
  await api(
    "experiments",
    {
      experiment_id: queued.experiment_id,
      previous: queued.id,
      name: "Concurrent",
      streams: [],
    },
    409,
  );
  console.log("CHECK_FAILURE");
  await page.locator(".job-state.failed").waitFor({ timeout: 40000 });
  await btn("Retry extraction").waitFor();
  assert.deepEqual((await api("experiments"))[0].job.failed, [2]);
  assert.equal((await api("datasets")).find((s) => s.id === raw.id).batches.length, 0);
  await shot("04-clip-recovery");
  await click("Retry extraction");
  await title("Hands · 8 streams").waitFor();
  console.log("Raw job published eight streams");
  await page.reload();
  await title("Hands · 8 streams").waitFor();
  assert.equal(posts, 2);
  const current = (await api("experiments"))[0];
  const batch = (await api("datasets")).find((s) => s.id === raw.id).batches[0];
  await api(
    "experiments",
    { experiment_id: current.experiment_id, previous: randomUUID(), name: "Stale", streams: [] },
    409,
  );
  await api(
    "experiments",
    {
      experiment_id: randomUUID(),
      name: "Mismatch",
      streams: ["hands"],
      version_id: video.id,
      reuse_job: batch.job,
    },
    409,
  );
  assert.equal(batch.job, current.job.id);
  assert.deepEqual(
    batch.units.filter((u) => !u.cached).map((u) => u.ordinal),
    [2],
  );
  console.log(
    "Missing clip 3 isolated. No partial publication. Recovered with 7 verified cache hits.",
  );
  assert.equal((await api("experiments/" + current.id + "/extract", {}, 202)).job_id, batch.job);
  assert.equal(new Set(batch.units.map((u) => u.extraction_id)).size, 8);
  await page.locator(".units summary").first().click();
  await shot("05-registered");
  await page.getByRole("button", { name: "Experiment actions", exact: true }).click();
  await click("Duplicate");
  await click("Create copy");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Hand motion baseline copy" })
    .waitFor();
  await nav("Continue to Extract →");
  await title("Hands · 8 streams").waitFor();
  await nav("Experiment overview");
  assert.equal((await api("experiments"))[0].reuse_job, batch.job);
  assert.equal(posts, 2);
  await dataset.selectOption(video.id);
  await click("Save draft & continue");
  await page.getByLabel("Pose", { exact: true }).check();
  await click("Save changes");
  await click("Start extraction");
  await page.locator(".job-state.running").waitFor();
  await click("Cancel job");
  await click("Confirm cancellation");
  await page.locator(".job-state.cancelled").waitFor();
  await btn("Retry extraction").waitFor();
  assert.equal((await api("datasets")).find((s) => s.id === video.id).batches.length, 0);
  await shot("06-cancelled");
  console.log("Cancellation verified, starting retry");
  await click("Retry extraction");
  await page.locator(".job-state.running").waitFor();
  await page.getByRole("progressbar").waitFor();
  await shot("07-live-extraction");
  await page.reload();
  await title("Hands + Pose · 16 streams").waitFor({ timeout: 90000 });
  await page.locator(".units summary").first().click();
  await shot("08-video-lineage");
  const v = (await api("datasets")).find((s) => s.id === video.id);
  assert.equal(v.batches.length, 1);
  assert.equal(new Set(v.batches[0].units.map((u) => u.task)).size, 2);
  assert.ok(v.batches[0].units.every((u) => u.frames === 12 && u.detected === 0));
  assert.equal(posts, 4);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 390) await shot("09-mobile");
  }
  await page.goto(original);
  await nav("Continue to Extract →");
  await title("Hands · 8 streams").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Intake browser passed. Two routes and unique versions, 8 registered raw streams, compatible duplication without submission, incompatible selection blocked, cancellation without publication, retry, reload, 16 MediaPipe streams, 12 frames each, zero detections on geometric clips. Mobile and accessibility passed.",
  );
} catch (error) {
  console.log(
    "Visible headings",
    await page.locator("main:not([hidden]) h1,main:not([hidden]) h2").allTextContents(),
    await page.locator(".job-state").allTextContents(),
    await page.locator(".job-detail li strong").allTextContents(),
    errors,
  );
  throw error;
} finally {
  await browser.close();
}
