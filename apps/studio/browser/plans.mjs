import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";

const load = async (file) =>
  JSON.parse(
    await readFile(
      new URL("../../../packages/contracts/features/" + file, import.meta.url),
      "utf8",
    ),
  );
const layouts = await load("layouts.json");
const presets = await load("presets.json");
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(app.resolvedUrls.local[0]);
  await page
    .getByRole("navigation", { name: "Studio" })
    .getByRole("link", { name: "Camera lab" })
    .click();
  const recognition = page.getByRole("link", { name: /Local recognition/ });
  assert.equal(await recognition.getAttribute("href"), "http://127.0.0.1:4176/");
  assert.equal(await recognition.getAttribute("rel"), "noreferrer");
  assert.equal(await recognition.getAttribute("target"), "_blank");
  await page.getByRole("link", { name: "Feature plans", exact: true }).click();
  const file = page.getByLabel("Preview file");
  async function upload(preset) {
    const report = {
      ...layouts[preset],
      format: "signlab-feature-preview/1",
      valid: 3750,
      total: 3780,
      excluded: 0,
      estimated_bytes: 15120,
      stages: [{ name: "positions", shape: [30, 63], valid: 1890, total: 1890 }],
    };
    await file.setInputFiles({
      name: preset + ".json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(report)),
    });
  }
  await upload("v1");
  await page.getByRole("alert").waitFor();
  await upload("A");
  await page.getByText("positions", { exact: true }).waitFor();
  await page.getByText("Technical details", { exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByText("Export plan JSON").click();
  const saved = await download;
  assert.deepEqual(JSON.parse(await readFile(await saved.path(), "utf8")), presets.A);
  await page.getByText("+ Add group").click();
  assert.equal(await page.getByRole("status").count(), 0);
  await page.getByLabel("Reference").selectOption("shoulders");
  await page.getByText("Hands and body pose", { exact: true }).waitFor();
  await page.getByText("Currently unsupported", { exact: true }).waitFor();
  await page.getByText("Save version").click();
  await page.getByText("Archive", { exact: true }).click();
  await page.reload();
  await page.getByLabel("Open preset or version").selectOption("0");
  await page.getByText("Restore").click();
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  const failures = await page.evaluate(async () =>
    (await window.axe.run()).violations.map((v) => [v.id, v.nodes.map((node) => node.target)]),
  );
  assert.deepEqual(failures, []);
  await page.setViewportSize({ width: 375, height: 760 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
  );
  assert.deepEqual(errors, []);
  console.log("Studio browser and accessibility checks passed.");
} finally {
  await browser?.close();
  await app.close();
}
