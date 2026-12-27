import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";

// Test-only display fixtures. There is no private API, and every write is denied.
const fixture = {
  id: "fixture-version",
  dataset_id: "fixture",
  dataset: "Five signs development",
  route: "raw",
  origin: "synthetic",
  digest: "test",
  permission: "generated",
  use: "extraction",
  train: 16,
  validation: 5,
  eligible: 21,
  duplicates: 0,
  excluded: 0,
  missing_files: 0,
  unmatched: 0,
  grouped: 21,
  classes: {},
  features: [],
  batches: [],
};
const base = {
  experiment_id: "sample",
  id: "sample-revision",
  name: "Generated sample 1234abcd",
  revision: 1,
  configured: false,
  trained: false,
  evaluated: false,
  scoring: null,
  preparing: null,
  version_id: fixture.id,
  streams: ["hands"],
  reuse_job: null,
  copied_from: null,
  job: null,
};
const items = [
  base,
  {
    ...base,
    id: "blocked-revision",
    experiment_id: "blocked",
    name: "Preprocessing check",
    reuse_job: "unregistered-extraction",
  },
  {
    ...base,
    id: "done-revision",
    experiment_id: "done",
    name: "Finished model comparison",
    evaluated: true,
    version_id: "recorded-version",
    revision: 4,
  },
];
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const writes = [];
  await page.route("**/monitor/**", async (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      writes.push(request.url());
      return await route.abort();
    }
    const endpoint = new URL(request.url()).pathname;
    const data = endpoint.endsWith("/experiments")
      ? items
      : endpoint.endsWith("/datasets")
        ? [
            fixture,
            { ...fixture, id: "recorded-version", dataset: "Recorded dataset", origin: "recorded" },
          ]
        : null;
    await route.fulfill({ status: data ? 200 : 404, json: data });
  });
  await page.goto(app.resolvedUrls.local[0] + "#experiments");
  const rows = page.locator(".experiments .item");
  await rows.nth(2).waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await page.getByText("Synthetic data", { exact: true }).count(), 2);
  assert.equal(
    await page
      .getByRole("progressbar", { name: `Workflow progress for ${base.name}` })
      .getAttribute("value"),
    "1",
  );
  assert.equal(
    await page.getByRole("link", { name: "Review Preprocessing check" }).getAttribute("href"),
    "#experiments/blocked/prepare",
  );
  assert.equal(
    await page
      .getByRole("link", { name: "View results for Finished model comparison" })
      .getAttribute("href"),
    "#experiments/done/register",
  );
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1024, 768],
    [841, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Page overflow at ${width}`,
    );
    const layouts = await rows.evaluateAll((elements) =>
      elements.map((row) => {
        const bounds = (selector) => row.querySelector(selector).getBoundingClientRect();
        const name = bounds(".experiment-identity");
        const progress = bounds(".experiment-workflow");
        const action = bounds(".btn");
        const rect = row.getBoundingClientRect();
        return {
          actionX: action.right,
          fits:
            action.right <= rect.right &&
            progress.right <= rect.right &&
            row.scrollWidth <= row.clientWidth,
          separate: name.right <= progress.left || name.bottom <= progress.top,
          actionSeparate: progress.right <= action.left || progress.bottom <= action.top,
        };
      }),
    );
    assert.ok(
      layouts.every(
        (layout) =>
          layout.fits &&
          layout.separate &&
          layout.actionSeparate &&
          layout.actionX === layouts[0].actionX,
      ),
      `Row alignment at ${width}`,
    );
    assert.deepEqual(
      await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
      [],
    );
    if (process.env.SIGNLAB_DASHBOARD_CAPTURE && width === 1440)
      await page.screenshot({ path: process.env.SIGNLAB_DASHBOARD_CAPTURE });
  }
  const filter = page.getByRole("searchbox", { name: "Filter experiments" });
  await filter.fill("recorded dataset");
  assert.equal(await rows.count(), 1);
  await filter.fill("not a match");
  await page.getByText("No experiments match your filter.").waitFor();
  assert.deepEqual(writes, []);
  console.log("Experiment rows, progress, state, responsive alignment and accessibility passed.");
} finally {
  await browser.close();
  await app.close();
}
