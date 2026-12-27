import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const paths = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = server.resolvedUrls.local[0];
  page.on("request", (r) => {
    if (!r.url().startsWith(url)) errors.push("Non-local request");
    paths.push(new URL(r.url()).pathname);
  });
  const link = (name) => page.getByRole("link", { name, exact: true }).click();
  const heading = (name) => page.getByRole("heading", { name, exact: true }).waitFor();
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const hasChunk = (prefix) =>
    paths.some((path) => path.includes("/" + prefix + "-") && path.endsWith(".js"));
  async function checkPage() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const failures = await page.evaluate(async () =>
      (await window.axe.run()).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    );
    assert.deepEqual(failures, []);
  }
  await page.goto(url + "#plans");
  await page.getByLabel("Plan name").fill("Keep my draft");
  assert.ok(!hasChunk("Results"));
  assert.equal(await page.locator("#nav a[href='#results']").count(), 0);
  await page.goto(url + "#results");
  await heading("Recall by sign");
  assert.ok(!hasChunk("LandmarkResults"));
  assert.ok(hasChunk("Results") && !hasChunk("Curves") && !hasChunk("Confusion"));
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await checkPage();
  await checkbox("GRU").focus();
  await page.keyboard.press("Space");
  await page.getByText("87.44%").waitFor();
  await checkbox("TCN").check();
  await page.getByText("Deselect a model to compare another.").waitFor();
  assert.ok(await checkbox("LSTM").isDisabled());

  // Hold the chart chunk while changing the selection and switching panels.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/Curves-*.js", async (route) => {
    await gate;
    await route.continue();
  });
  const started = page.waitForRequest("**/Curves-*.js");
  await link("Training");
  await started;
  const finished = page.waitForResponse("**/Curves-*.js");
  await checkbox("Mamba").uncheck();
  await link("Confusion");
  await heading("Confusion matrix");
  release();
  await finished;
  await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("rows");
  await page.getByRole("combobox", { name: "Run", exact: true }).selectOption("44");
  await page.getByText("694 predictions per model.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("table").count(), 3);
  assert.equal(await page.getByRole("table", { name: "Mamba" }).count(), 0);
  assert.equal(await page.getByRole("slider").count(), 0);
  await checkPage();

  await page.reload();
  await heading("Confusion matrix");
  assert.equal(
    await page.getByRole("combobox", { name: "Show", exact: true }).inputValue(),
    "rows",
  );
  assert.equal(await page.getByRole("combobox", { name: "Run", exact: true }).inputValue(), "44");
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await link("Training");
  await heading("Learning curves");
  assert.equal(await page.getByRole("combobox", { name: "Seed", exact: true }).inputValue(), "44");
  await page.getByRole("slider").press("End");
  await page.getByText("Epoch 30", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Loss" }).click();
  await checkPage();
  await page.setViewportSize({ width: 320, height: 760 });
  await checkPage();
  for (const [view, title] of [
    ["By sign", "Recall by sign"],
    ["Confusion", "Confusion matrix"],
    ["Performance", "CPU inference time"],
    ["Seeds", "Matched seeds"],
    ["Replay", "Guided replay"],
  ]) {
    await link(view);
    await heading(title);
    await checkPage();
  }
  await page.getByRole("button", { name: "Edit models" }).click();
  await checkbox("LSTM").check();
  await page.getByRole("button", { name: "Done" }).click();
  assert.equal(await page.getByRole("table").count(), 4);
  await page.getByRole("button", { name: "Open menu" }).click();
  await link("Feature plans");
  await page.getByLabel("Plan name").fill("Keep this draft");
  await page.goto(url + "#results");
  await heading("Recall by sign");
  await link("Landmark study");
  await heading("Change in accuracy");
  assert.ok(hasChunk("LandmarkResults"));
  await link("Full set (694)");
  await page.getByRole("link", { name: /Change the reference frame/ }).click();
  await page.getByText(/One Yes clip lacked shoulder data/).waitFor();
  await page.getByText("Coverage for all ten plans").click();
  await page.getByText("Training and inference time").click();
  await checkPage();
  await page.setViewportSize({ width: 1200, height: 850 });
  await checkPage();
  assert.ok(!hasChunk("GridResults"));
  await link("Models × inputs");
  await heading("Validation accuracy");
  assert.ok(hasChunk("GridResults"));
  const scores = page.getByRole("table", { name: "Accuracy and rank by input" });
  assert.equal(await scores.getByRole("link").count(), 9);
  await scores.getByRole("link", { name: /Mamba · Body path/ }).click();
  await heading("Mamba · Body path");
  const reference = page.getByRole("combobox", { name: "Compare with" });
  await reference.selectOption("cnn-transformer-v1__A-body");
  await page.waitForURL(/ref=cnn-transformer-v1__A-body/);
  await link("Full set (694)");
  await page.getByText(/The body path misses one Yes/).waitFor();
  await page.getByText("Accuracy by seed", { exact: true }).click();
  await page.getByText("Confusions and misses", { exact: true }).click();
  await page.getByText("Coverage, training and CPU timing", { exact: true }).click();
  await checkPage();
  await page.setViewportSize({ width: 320, height: 760 });
  await checkPage();
  await page.setViewportSize({ width: 1200, height: 850 });
  await link("Model architectures");
  await heading("Model results");
  await link("Feature plans");
  await heading("Feature plans");
  assert.equal(await page.getByLabel("Plan name").inputValue(), "Keep this draft");
  assert.deepEqual(errors, []);
  console.log("Studio results, lazy loading, navigation and accessibility checks passed.");
} finally {
  await browser?.close();
  await server.close();
}
