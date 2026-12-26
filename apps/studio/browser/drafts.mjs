import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";

const origin = {
  dataset_id: "dataset",
  route: "video",
  origin: "synthetic",
  digest: "test",
  permission: "test",
  use: "extraction",
  train: 16,
  validation: 5,
  eligible: 21,
  grouped: 21,
  excluded: 0,
  missing_files: 0,
  unmatched: 0,
  duplicates: 0,
  classes: { yes: 5, no: 4, hello: 4, please: 4, "thank you": 4 },
  features: [],
  batches: [],
};
const sources = [
  { ...origin, id: "first", route: "raw", dataset: "Five signs development" },
  { ...origin, id: "second", digest: "test-second", dataset: "Second dataset" },
  {
    ...origin,
    id: "review",
    digest: "test-review",
    dataset: "Motion study raw",
    route: "raw",
    train: 0,
    validation: 0,
    eligible: 8,
    grouped: 8,
    duplicates: 1,
    classes: { yes: 4, hello: 4 },
  },
];
const frozen = {
  experiment_id: "sample",
  id: "frozen",
  draft: false,
  name: "Original name",
  revision: 1,
  configured: true,
  trained: true,
  evaluated: true,
  version_id: "first",
  streams: ["hands"],
  reuse_job: "old-job",
  copied_from: null,
  job: null,
  scoring: null,
  preparing: null,
};
let current = { ...frozen };
const writes = [];
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
  page.setDefaultTimeout(8000);
  await page.route("**/monitor/**", async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    let data;
    if (request.method() === "GET") {
      if (endpoint.endsWith("/experiments")) data = [current];
      if (endpoint.endsWith("/datasets")) data = sources;
      if (endpoint.endsWith("/experiment-revisions")) data = [frozen];
    } else {
      const body = request.postDataJSON();
      writes.push({ endpoint, body });
      if (endpoint.endsWith("/rename")) {
        assert.equal(body.previous_name, current.name);
        current = { ...current, name: body.name };
        data = { id: current.experiment_id };
      } else if (endpoint.endsWith("/experiments")) {
        assert.equal(body.previous, current.id);
        current = {
          ...current,
          id: "draft-" + writes.length,
          draft: true,
          version_id: body.version_id,
          streams: body.streams,
          reuse_job: null,
          trained: false,
          evaluated: false,
          configured: false,
        };
        data = { id: current.experiment_id, revision_id: current.id };
      }
    }
    await route.fulfill({ status: data ? 200 : 404, json: data ?? {} });
  });
  await page.goto(app.resolvedUrls.local[0] + "#experiments/sample");
  await page.getByRole("heading", { name: "Select a dataset" }).waitFor();
  assert.equal(await page.getByLabel("Experiment name").count(), 0);
  assert.equal(await page.getByLabel("Pose", { exact: true }).count(), 0);
  assert.equal(await page.locator(".dataset-selection").count(), 1);
  assert.equal(await page.locator(".lineage").count(), 0);
  assert.equal(
    await page.getByRole("link", { name: "Manage datasets" }).getAttribute("href"),
    "#datasets",
  );
  assert.equal(await page.getByRole("option", { name: "Five signs development" }).count(), 1);
  assert.equal(
    await page
      .locator(".dataset-metrics dd span")
      .allTextContents()
      .then((v) => v.join("|")),
    "21|5",
  );
  assert.deepEqual(await page.locator(".dataset-metrics dt").allTextContents(), [
    "Sign examples",
    "Unique signs",
  ]);
  const footer = page.locator(".dataset-summary-footer");
  const details = footer.locator("details");
  const footnote = page.locator(".dataset-type-note");
  assert.equal(await footnote.textContent(), "* Generated for workflow testing only.");
  assert.equal(await page.locator(".dataset-facts dd sup").textContent(), "*");
  assert.equal(
    await page.locator(".dataset-facts dd[aria-describedby]").getAttribute("aria-describedby"),
    await footnote.getAttribute("id"),
  );
  assert.equal(await page.locator(".dataset-type-note + details").count(), 1);
  assert.equal(await footer.evaluate((el) => getComputedStyle(el).borderTopWidth), "1px");
  assert.equal(await details.evaluate((el) => getComputedStyle(el).borderTopWidth), "0px");
  const sourceReview = details.getByRole("heading", { name: "Source review", exact: true });
  const warning = page.getByRole("button", { name: "Review sign example issues" });
  assert.equal(await warning.count(), 0);
  assert.equal(await page.getByText("Existing hand landmarks", { exact: true }).isVisible(), true);
  assert.equal(await page.getByText("Signer/session coverage", { exact: true }).isVisible(), false);
  assert.equal(await page.getByText("Approved use", { exact: true }).isVisible(), false);
  await details.locator("summary").click();
  assert.equal(await sourceReview.count(), 0);
  assert.equal(await page.getByText(/Not approved for independent evaluation/).count(), 0);
  assert.equal(await page.getByText("21 / 21 examples").isVisible(), true);
  assert.equal(
    await page.getByText("Extraction, training & validation", { exact: true }).isVisible(),
    true,
  );
  for (const label of [
    "Dataset ID",
    "Version ID",
    "Manifest SHA-256",
    "Approval digest",
    "Permitted use",
  ]) {
    assert.equal(await details.getByText(label, { exact: true }).count(), 0);
  }
  if (process.env.SIGNLAB_DETAILS_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_DETAILS_CAPTURE });
  await details.locator("summary").click();
  assert.equal(await page.locator(".dataset-class-list > div").count(), 5);
  assert.deepEqual(await page.locator(".dataset-split dd").allTextContents(), ["16", "5"]);
  await page.getByRole("link", { name: "Manage datasets" }).click();
  await page.getByRole("heading", { name: "Five signs development", exact: true }).waitFor();
  assert.equal(await page.getByText(/Not approved for independent evaluation/).isVisible(), true);
  assert.deepEqual(await page.locator(".counts small").allTextContents(), [
    "Eligible",
    "Excluded",
    "Duplicates",
    "Unmatched",
  ]);
  const provenance = page
    .locator("details")
    .filter({ has: page.getByText("Provenance & permissions", { exact: true }) });
  await provenance.locator("summary").click();
  assert.deepEqual(await provenance.locator("dt").allTextContents(), [
    "Dataset ID",
    "Version ID",
    "Manifest SHA-256",
    "Approval digest",
  ]);
  assert.deepEqual(await provenance.locator("code").allTextContents(), [
    "dataset",
    "first",
    "test",
    "test",
  ]);
  assert.equal(await provenance.getByRole("button", { name: "Copy", exact: true }).count(), 4);
  await page.goto(app.resolvedUrls.local[0] + "#experiments/sample");
  await page.getByRole("heading", { name: "Select a dataset" }).waitFor();
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  const menu = page.getByRole("button", { name: "Experiment actions", exact: true });
  for (const width of [1440, 946, 840, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const select = page.getByRole("combobox", { name: "Dataset version" });
    const control = await select.boundingBox();
    const chevron = await page.locator(".dataset-select-control > svg").boundingBox();
    assert.equal(control.x + control.width - chevron.x - chevron.width, 14);
    assert.ok(await select.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight) >= 40));
    await menu.click();
    const bounds = await page.locator(".experiment-menu").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, "Action menu fits " + width);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await menu.click();
    assert.deepEqual(
      await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
      [],
    );
  }
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.emulateMedia({ forcedColors: "active" });
  assert.equal(await page.locator(".dataset-select-control > svg").isVisible(), false);
  assert.equal(
    await page
      .getByRole("combobox", { name: "Dataset version" })
      .evaluate((el) => getComputedStyle(el).appearance),
    "auto",
  );
  await page.emulateMedia({ forcedColors: "none" });
  await menu.click();
  await page.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  await menu.click();
  await page.getByRole("heading", { name: "Select a dataset" }).click();
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  await menu.click();
  if (process.env.SIGNLAB_MENU_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_MENU_CAPTURE });

  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByLabel("Experiment name").fill("Renamed experiment");
  await page.getByRole("button", { name: "Save name" }).click();
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Renamed experiment" })
    .waitFor();
  if (process.env.SIGNLAB_DRAFT_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_DRAFT_CAPTURE });
  assert.equal(current.id, frozen.id);
  assert.equal(writes.length, 1);

  const dataset = page.getByRole("combobox", { name: "Dataset version" });
  const draftButton = page.getByRole("button", { name: "Save draft & continue", exact: true });
  await dataset.selectOption("review");
  assert.equal(await warning.isVisible(), true);
  assert.ok(await warning.evaluate((el) => el.closest("dt").textContent.includes("Sign examples")));
  assert.equal(await page.getByText("Training unavailable", { exact: true }).count(), 0);
  assert.equal(
    await page.getByRole("heading", { name: "Training & validation split" }).isVisible(),
    true,
  );
  assert.deepEqual(await page.locator(".dataset-split dd").allTextContents(), ["—", "—"]);
  assert.equal(await page.getByText("No approved split", { exact: true }).isVisible(), true);
  const summary = details.locator("summary");
  if (process.env.SIGNLAB_WARNING_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_WARNING_CAPTURE });
  const tooltip = page.getByRole("tooltip");
  await warning.hover();
  await tooltip.waitFor();
  assert.equal(await tooltip.textContent(), "1 duplicate clip");
  if (process.env.SIGNLAB_TOOLTIP_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_TOOLTIP_CAPTURE });
  await page.getByRole("heading", { name: "Dataset overview" }).hover();
  await tooltip.waitFor({ state: "hidden" });
  await warning.focus();
  await tooltip.waitFor();
  await page.keyboard.press("Escape");
  await tooltip.waitFor({ state: "hidden" });
  await warning.click();
  await tooltip.waitFor();
  await summary.click();
  await tooltip.waitFor({ state: "hidden" });
  assert.equal(await sourceReview.count(), 0);
  assert.equal(await details.getByText("Extraction only", { exact: true }).isVisible(), true);
  await summary.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await warning.hover();
  await tooltip.waitFor();
  const tipBounds = await tooltip.boundingBox();
  assert.ok(tipBounds.x >= 0 && tipBounds.x + tipBounds.width <= 390);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  await dataset.selectOption("first");
  await page.getByRole("link", { name: /Continue to Extract/ }).waitFor();
  for (const width of [1440, 1200, 946, 840, 410, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    // Exercise wider system fonts even when the local default fits a compact row.
    const font =
      width === 410
        ? await page.addStyleTag({ content: ".flow small { letter-spacing: 1.4px; }" })
        : null;
    const before = await page.locator(".dataset-selection").boundingBox();
    await dataset.selectOption("second");
    await draftButton.waitFor();
    assert.equal(await page.getByText("Recorded videos", { exact: true }).isVisible(), true);
    const after = await page.locator(".dataset-selection").boundingBox();
    assert.equal(after.y, before.y, "Draft edits must not push down the dataset panel at " + width);
    assert.equal(await page.locator(".notice").count(), 0);
    assert.equal(
      await draftButton.getAttribute("aria-description"),
      "Saves a new draft. Previous results remain in revision history.",
    );
    assert.equal(await page.getByRole("link", { name: "Dataset Unsaved" }).count(), 1);
    await dataset.selectOption("first");
    await page.getByRole("link", { name: /Continue to Extract/ }).waitFor();
    await font?.evaluate((el) => el.remove());
  }
  await page.setViewportSize({ width: 1200, height: 820 });
  await dataset.selectOption("second");
  await draftButton.click();
  await page.getByRole("heading", { name: "Landmark streams" }).waitFor();
  assert.equal(current.revision, frozen.revision);
  assert.equal(current.draft, true);
  await page.getByLabel("Pose", { exact: true }).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Start extraction" }).waitFor();
  assert.deepEqual(current.streams, ["hands", "pose"]);
  assert.equal(current.revision, 1);
  assert.equal(writes.length, 3);
  assert.ok(writes.every((write) => !write.endpoint.endsWith("/extract")));
  await menu.click();
  await page.getByRole("button", { name: "Data lineage", exact: true }).click();
  await page.getByRole("dialog", { name: "Data lineage" }).waitFor();
  assert.equal(await page.getByText("Draft ID", { exact: true }).count(), 1);
  await page
    .getByRole("link", { name: "Revision history", exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("heading", { name: "Revision history", exact: true }).waitFor();
  await page.getByText(/Revision 1 .* Five signs development/).click();
  await page.getByText("Original name", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Extraction job" }).waitFor();
  assert.equal(writes.length, 3);
  assert.equal(frozen.id, "frozen");
  console.log(
    "Dataset focus, independent rename, draft edits, and historical revision access passed.",
  );
} finally {
  await browser.close();
  await app.close();
}
