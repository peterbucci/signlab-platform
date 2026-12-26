import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { preview } from "vite";
import { reviewDatasetChanges } from "./model-layout.mjs";

// A generated catalog projection. Intercept submissions without contacting a worker.
const study = {
  experiment_id: "prepare-review",
  id: "frozen-prepare-review",
  name: "Generated development experiment",
  revision: 1,
  draft: false,
  version_id: "generated",
  streams: ["hands"],
  reuse_job: "registered-extraction",
  job: null,
  copied_from: null,
  preparing: null,
  configured: false,
  trained: false,
  evaluated: false,
  scoring: null,
};
const source = {
  id: "generated",
  dataset_id: "generated-dataset",
  dataset: "Five signs development",
  route: "raw",
  origin: "synthetic",
  digest: "generated-review",
  permission: "generated-only",
  use: "development",
  train: 16,
  validation: 5,
  eligible: 21,
  grouped: 21,
  excluded: 0,
  missing_files: 0,
  unmatched: 0,
  duplicates: 0,
  classes: { yes: 4, no: 4, hello: 5, please: 4, "thank you": 4 },
  clip_labels: Array.from(
    { length: 21 },
    (_, i) => ["hello", "no", "please", "thank you", "yes"][i % 5],
  ),
  features: [],
  batches: [
    {
      job: study.reuse_job,
      receipt: "generated-receipt",
      streams: ["hands"],
      units: Array.from({ length: 21 }, (_, ordinal) => ({
        ordinal,
        stream: "hands",
        extraction_id: `extraction-${ordinal}`,
        artifact_id: `artifact-${ordinal}`,
        task: null,
        frames: ordinal === 20 ? 7 : 48,
        detected: ordinal === 20 ? 7 : 48,
        missing_shoulders: null,
        cached: false,
        sha256: "generated-only",
      })),
    },
  ],
};
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(8000);
  const writes = [];
  const history = [];
  const studies = [study];
  await page.route("**/monitor/**", async (route) => {
    const req = route.request();
    const endpoint = new URL(req.url()).pathname;
    if (endpoint.endsWith("/jobs/active-preview/events")) {
      if (new URL(req.url()).searchParams.has("stream")) return route.abort();
      return route.fulfill({
        json: {
          format: "signlab-events/1",
          reset: true,
          trimmed_through: 0,
          job: { ...history[0].job, attempts: 1, event_seq: 1, output_id: null },
          events: [{ seq: 1, kind: "progress", ordinal: 1, completed: 12, total: 21 }],
        },
      });
    }
    if (req.method() !== "GET") {
      const body = req.postDataJSON();
      writes.push(body);
      if (endpoint.endsWith("/rename")) {
        study.name = body.name;
        return route.fulfill({ json: { id: study.experiment_id } });
      }
      if (endpoint.endsWith("/experiments")) {
        studies.push({ ...study, ...body, id: "copy-revision" });
        return route.fulfill({ json: { id: body.experiment_id } });
      }
    }
    const data = endpoint.endsWith("/experiments")
      ? studies
      : endpoint.endsWith("/datasets")
        ? [source]
        : endpoint.endsWith("/experiment-revisions")
          ? [study]
          : endpoint.endsWith("/prepare")
            ? history
            : endpoint.endsWith("/model")
              ? { binding: null, history: [] }
              : endpoint.endsWith("/train")
                ? { dataset: null, runs: [] }
                : endpoint.endsWith("/evaluate")
                  ? { entries: [], protocols: [] }
                  : null;
    await route.fulfill({ status: data === null ? 404 : 200, json: data ?? {} });
  });
  await page.goto(app.resolvedUrls.local[0] + "#experiments/prepare-review/prepare");
  const heading = page.getByRole("heading", { name: "Prepare", exact: true });
  await heading.waitFor();
  const plan = page.locator(".prepare-plan");
  const choices = plan.getByRole("combobox", { name: "Feature plan" });
  const samples = page.locator(".prepare-action").getByRole("combobox", { name: "Sign example" });
  const preview = page.getByRole("button", { name: "Run preview" });
  const build = page.getByRole("button", { name: "Build features" });
  const toggle = page.getByRole("button", { name: /Preview transformations/ });
  await build.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await samples.count(), 0);
  assert.equal(await page.locator(".heading a[href='#plans']").count(), 0);
  assert.equal(await page.locator(".heading a[href^='#jobs/']").count(), 0);
  assert.equal(await page.locator(".prepare-select-control > svg").count(), 2);
  assert.equal(await choices.isEnabled(), true);
  assert.deepEqual(await page.locator(".prepare-grid > section > h2").allTextContents(), [
    "Feature configuration",
    "Expected model input",
  ]);
  const dimensions = page.locator(".prepare-dimensions strong");
  assert.deepEqual(await dimensions.allTextContents(), ["30", "126"]);
  const disclosures = page.locator(".prepare-info > details > summary");
  assert.deepEqual(await disclosures.allTextContents(), []);
  const tools = page.locator(".heading .stage-tools");
  const menu = tools.getByRole("button", { name: "Experiment actions" });
  const lineage = page.getByRole("dialog", { name: "Data lineage" });
  const openLineage = async () => {
    await menu.click();
    await tools.getByRole("button", { name: "Data lineage", exact: true }).click();
    await lineage.waitFor();
  };
  const closeLineage = async () => {
    await lineage.getByRole("button", { name: "Close" }).click();
    assert.ok(await menu.evaluate((el) => document.activeElement === el));
  };
  assert.ok(await tools.getByRole("button", { name: "Continue to Model →" }).isDisabled());
  await openLineage();
  await lineage.getByText("Selected extraction IDs").click();
  await lineage.getByText("extraction-0", { exact: true }).waitFor();
  await closeLineage();
  const details = page.getByText("Plan details", { exact: true });
  const input = page.locator(".prepare-input");
  const digest = input.getByText("Plan SHA-256", { exact: true });
  await input.getByText("Supported", { exact: true }).waitFor();
  await choices.selectOption({ label: "v1 · Historical live v1" });
  assert.deepEqual(await dimensions.allTextContents(), ["30", "126"]);
  await input.getByText("Currently unsupported", { exact: true }).waitFor();
  await choices.selectOption({ label: "D" });
  assert.deepEqual(await dimensions.allTextContents(), ["30", "288"]);
  assert.equal(await digest.isVisible(), false);
  await details.click();
  await input.getByText("Hands and body pose").waitFor();
  await input.getByText("Tracked with a validity mask").waitFor();
  const maskHint = input.getByRole("button", { name: "About missing landmarks" });
  await maskHint.focus();
  await input.getByRole("tooltip").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await input.getByRole("tooltip").count(), 0);
  await input.getByText("Feature breakdown", { exact: true }).click();
  const table = input.getByRole("table", { name: "Features per time step" });
  assert.equal(await table.locator("tfoot td").innerText(), "288");
  assert.equal(await table.locator("tbody tr").count(), 13);
  assert.equal(await digest.isVisible(), false);
  await input.getByText("Technical details", { exact: true }).click();
  assert.equal(await digest.isVisible(), true);
  await input.getByText("Channel order (288)").click();
  assert.equal(await input.locator("ol li").count(), 288);
  await page.getByRole("link", { name: "Export plan JSON" }).waitFor();
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await details.click();
  await choices.selectOption({ label: "A · Corrected desktop v2" });
  if (process.env.SIGNLAB_PREPARE_CAPTURE) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.querySelector("main")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    });
    await page.screenshot({ path: process.env.SIGNLAB_PREPARE_CAPTURE });
  }
  const edit = page.getByRole("button", { name: "Edit transformations" });
  const editor = page.locator("#plan-editor");
  assert.equal(await editor.isVisible(), false);
  await edit.click();
  assert.ok((await editor.boundingBox()).width > (await plan.boundingBox()).width);
  const groups = editor.locator(".group-list button");
  assert.equal(await groups.count(), 1);
  await choices.selectOption({ label: "C-torso" });
  assert.equal(await groups.count(), 10);
  await groups.nth(3).click();
  await editor.getByText("Group 4 of 10").waitFor();
  assert.equal(await editor.locator(".group-settings").count(), 1);
  await editor.getByText("1. Left shoulder", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "Move up" }).click();
  await editor.getByText("Group 3 of 10").waitFor();
  await editor.getByText("1. Left shoulder", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "Remove", exact: true }).click();
  assert.equal(await groups.count(), 9);
  await editor.getByRole("button", { name: "+ Add group" }).click();
  await editor.getByText("Group 10 of 10").waitFor();
  await editor.getByLabel("Append landmark").selectOption("primary.8");
  await editor.getByText("2. Primary index tip", { exact: true }).waitFor();
  await editor.getByLabel("Measurement").selectOption("2");
  assert.match(await groups.last().innerText(), /Acceleration/);
  await page.setViewportSize({ width: 375, height: 820 });
  await editor.getByLabel("Select feature group").selectOption("1");
  await editor.getByText("Group 2 of 10").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 900 });
  await edit.click();
  assert.equal(writes.length, 0);
  await choices.selectOption({ label: "B" });
  assert.deepEqual(await dimensions.allTextContents(), ["30", "252"]);
  await page.getByRole("heading", { name: "Check inputs" }).waitFor();
  assert.equal(await build.count(), 0);
  await choices.selectOption({ label: "A · Corrected desktop v2" });
  await toggle.click();
  assert.equal(await samples.locator("option:checked").innerText(), "Hello · Clip 1 · 48 frames");
  await page.getByText(/See how the selected transformations affect one sign example/).waitFor();
  assert.equal(await page.locator(".preview-summary").count(), 0);
  await samples.selectOption({ label: "Thank you · Clip 4 · 48 frames" });
  assert.equal(await samples.inputValue(), "3");
  await samples.selectOption("20");
  assert.ok(await preview.isDisabled());
  await page.getByText(/fewer than ten hand observations/).waitFor();
  assert.ok(await build.isEnabled());
  assert.equal(writes.length, 0);
  await build.click();
  await page.waitForFunction(
    () => !document.querySelector(".prepare-toolbar button.primary:disabled"),
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].action, "build");
  assert.equal(writes[0].sample, null);
  assert.equal(writes[0].preview, null);
  await samples.selectOption("0");
  await preview.waitFor();
  // The experiment menu preserves the extraction history link.
  await openLineage();
  assert.equal(
    await page.getByRole("link", { name: "Extraction history" }).getAttribute("href"),
    "#jobs/registered-extraction",
  );
  await closeLineage();
  for (const width of [1920, 1440, 1024, 840, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      `Prepare must fit at ${width}px`,
    );
  }
  const load = async (name) =>
    JSON.parse(
      await readFile(
        new URL("../../../packages/contracts/features/" + name + ".json", import.meta.url),
        "utf8",
      ),
    ).A;
  const layout = await load("layouts");
  const previewEntry = {
    job: {
      handler: "preview",
      job_id: "generated-preview",
      status: "succeeded",
      created_at: "2026-12-25T19:15:00Z",
    },
    recipe: await load("presets"),
    digest: layout.plan_sha256,
    sample: 0,
    summary: {
      pins: { eligible: Array.from({ length: 20 }, (_, i) => i), train: 15, validation: 5 },
      preview: {
        ...layout,
        format: "signlab-feature-preview/1",
        valid: 3780,
        total: 3780,
        excluded: 0,
        estimated_bytes: 302400,
        stages: [
          { name: "observations", shape: [48, 21, 3], valid: 3024, total: 3024 },
          ...["resample", "center", "scale", "smooth"].map((name) => ({
            name,
            shape: [30, 63],
            valid: 1890,
            total: 1890,
          })),
          ...["append-velocity", "standardize"].map((name) => ({
            name,
            shape: [30, 126],
            valid: 3780,
            total: 3780,
          })),
        ],
      },
    },
  };
  history.push({
    ...previewEntry,
    job: { ...previewEntry.job, status: "running", job_id: "active-preview" },
    summary: null,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  const progress = page.locator(".preview-progress");
  await progress.getByText("12 of 21 examples checked").waitFor();
  assert.equal(await progress.getByRole("progressbar").getAttribute("value"), "12");
  assert.equal(
    await progress.getByRole("link", { name: "View job" }).getAttribute("href"),
    "#jobs/active-preview",
  );
  assert.equal(await page.locator(".job-panels").count(), 0);
  await toggle.click();
  assert.ok(await samples.isDisabled());
  assert.ok(await build.isDisabled());
  assert.ok(await page.getByRole("button", { name: "Previewing…" }).isDisabled());
  await progress.getByRole("button", { name: "Cancel" }).click();
  await progress.getByRole("button", { name: "Keep running" }).click();
  assert.equal(writes.length, 1);
  history[0].job.status = "cancelled";
  await page.reload();
  await page.getByText("Preview cancelled.", { exact: false }).waitFor();
  await toggle.click();
  assert.ok(await page.getByRole("button", { name: "Retry preview" }).isEnabled());
  history[0] = previewEntry;
  await page.reload();
  await page.getByRole("button", { name: "Build features" }).waitFor();
  await toggle.click();
  await page
    .locator(".build-summary")
    .getByText("15 training · 5 validation · 1 excluded")
    .waitFor();
  await page
    .locator(".build-summary")
    .getByText("Clip 21 has fewer than 10 hand observations.")
    .waitFor();
  await page.locator(".build-summary").getByText("Estimated storage · 302.4 KB").waitFor();
  const example = page.locator("#transformation-preview");
  assert.doesNotMatch(
    await example.locator(".preview-summary").innerText(),
    /training|validation|storage|Clip 21|Verified preview/,
  );
  const values = example.locator(".preview-metrics dd");
  assert.deepEqual(await values.allInnerTexts(), ["48", "30", "126", "100%"]);
  await values.last().getByRole("button").focus();
  await example.getByRole("tooltip").filter({ hasText: "3,780 of 3,780 valid" }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await example.getByRole("tooltip").count(), 0);
  const stages = page.locator(".preview-summary table");
  assert.equal(await stages.isVisible(), false);
  await page.locator(".preview-summary summary").click();
  await stages.waitFor();
  assert.deepEqual(await stages.locator("tbody th").allTextContents(), [
    "Original landmarks",
    "Resampling",
    "Wrist centering",
    "Scale normalization",
    "Motion smoothing",
    "Velocity calculation",
    "Standardization",
  ]);
  await stages.getByRole("button").nth(1).hover();
  await stages.getByRole("tooltip").filter({ hasText: "1,890 of 1,890 valid" }).waitFor();
  await page.keyboard.press("Escape");
  if (process.env.SIGNLAB_CLIP_CAPTURE)
    await page.screenshot({ path: process.env.SIGNLAB_CLIP_CAPTURE, fullPage: true });
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await page.getByText("Processing stages", { exact: true }).count(), 1);
  assert.ok(await page.getByRole("table", { name: "Processing stages" }).isVisible());
  await samples.selectOption("3");
  assert.equal(await values.count(), 0);
  assert.equal(await page.locator(".build-summary").count(), 1);
  await samples.selectOption("0");
  await choices.selectOption({ label: "v1 · Historical live v1" });
  assert.equal(await page.locator(".build-summary").count(), 0);
  assert.equal(await values.count(), 0);
  await choices.selectOption({ label: "A · Corrected desktop v2" });
  await build.click();
  await page.waitForFunction(
    () => !document.querySelector(".prepare-toolbar button.primary:disabled"),
  );
  assert.equal(writes[1].preview, previewEntry.job.job_id);
  assert.equal(writes[1].sample, 0);
  history.unshift({
    ...previewEntry,
    job: {
      handler: "build",
      job_id: "generated-build",
      status: "succeeded",
      created_at: "2026-12-25T19:20:00Z",
      output_id: "generated-receipt",
    },
    parent: null,
    sample: null,
    processed_id: "processed",
    available: true,
    summary: {
      pins: {
        ...previewEntry.summary.pins,
        split: "generated-split",
        code: "generated-code",
        order: "generated-order",
        adapter: "generated-adapter",
      },
      output: { version: "generated", sha256: "generated", size: 302400, cache_hit: false },
    },
  });
  await page.reload();
  await page.getByRole("link", { name: "Continue to Model →" }).waitFor();
  const prepared = page.getByRole("heading", { name: "Dataset prepared" });
  await prepared.waitFor();
  await page
    .locator(".build-summary")
    .getByText("15 training · 5 validation · 1 excluded")
    .waitFor();
  assert.deepEqual(await disclosures.allTextContents(), ["Preparation history · 2"]);
  const historyToggle = disclosures.first();
  const entries = page.locator(".prep-entry");
  assert.equal(await entries.first().isVisible(), false);
  await historyToggle.click();
  const buildRow = entries.first().locator("summary");
  assert.match(await buildRow.innerText(), /Build.*A · Single hand.*Completed/s);
  assert.equal(await buildRow.locator("time").getAttribute("datetime"), "2026-12-25T19:20:00Z");
  assert.ok(!(await buildRow.innerText()).includes(layout.plan_sha256.slice(0, 8)));
  assert.match(await entries.last().locator("summary").innerText(), /Preview/);
  if (process.env.SIGNLAB_HISTORY_CAPTURE) {
    await page.screenshot({ path: process.env.SIGNLAB_HISTORY_CAPTURE });
  }
  await buildRow.click();
  await entries.first().getByText("Last successful build").waitFor();
  await entries.first().getByText("generated-receipt", { exact: true }).waitFor();
  assert.equal(
    await entries.first().getByRole("link", { name: "View job" }).getAttribute("href"),
    "#jobs/generated-build",
  );
  await entries.last().locator("summary").click();
  await entries.last().getByText("Hello · Clip 1").waitFor();
  await choices.selectOption({ label: "v1 · Historical live v1" });
  await page.getByText(/Your last build used A · Single hand. Build again to apply v1/).waitFor();
  await menu.click();
  assert.ok(await tools.getByRole("button", { name: "Duplicate" }).isDisabled());
  await page.keyboard.press("Escape");
  assert.equal(await prepared.count(), 0);
  assert.equal(await page.getByRole("link", { name: /Continue to Model/ }).count(), 0);
  await choices.selectOption({ label: "A · Corrected desktop v2" });
  await prepared.waitFor();
  await toggle.click();
  await page.getByText(/If you run another preview/).waitFor();
  await samples.selectOption("20");
  assert.ok(await page.getByRole("link", { name: /Continue to Model/ }).isVisible());
  await toggle.click();
  assert.equal(await page.locator(".prepare-action a[href^='#jobs/']").count(), 0);
  await openLineage();
  await lineage.getByRole("heading", { name: "Feature lineage" }).waitFor();
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () =>
      (await window.axe.run()).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ),
    [],
  );
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await closeLineage();
  assert.equal(
    await tools.getByRole("link", { name: "Continue to Model →" }).getAttribute("href"),
    "#experiments/prepare-review/model",
  );
  history.unshift({
    ...previewEntry,
    job: { ...previewEntry.job, job_id: "new-preview", created_at: "2026-12-25T19:25:00Z" },
  });
  await page.reload();
  await page.getByText(/You previewed a clip after the last build/).waitFor();
  assert.deepEqual(await disclosures.allTextContents(), ["Preparation history · 3"]);
  assert.equal(await page.getByRole("link", { name: /Continue to Model/ }).count(), 0);
  await historyToggle.click();
  await entries.nth(1).locator("summary").click();
  await entries.nth(1).getByText("Last successful build").waitFor();
  history.shift();
  history[0].available = false;
  await page.reload();
  await page.getByText(/saved output could not be verified/).waitFor();
  assert.equal(await prepared.count(), 0);
  assert.equal(await page.getByRole("link", { name: /Continue to Model/ }).count(), 0);
  history.length = 0;
  source.route = "video";
  study.streams.push("pose");
  const batch = source.batches[0];
  batch.streams.push("pose");
  batch.units.push(
    ...batch.units.map((u) => ({
      ...u,
      stream: "pose",
      extraction_id: "pose-" + u.ordinal,
      missing_shoulders: u.ordinal === 0 ? 2 : 0,
    })),
  );
  await page.reload();
  await build.waitFor();
  assert.equal(await page.locator(".prepare-block").count(), 0);
  await choices.selectOption({ label: "A-body" });
  await page.getByText(/Shoulder landmarks are missing in 2 frames/).waitFor();
  // Walk the headings using a registered extraction and blocked downstream stages.
  const root = app.resolvedUrls.local[0] + "#experiments/prepare-review";
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(root);
  await tools.getByRole("link", { name: "Continue to Extract →" }).click();
  await tools.getByRole("link", { name: "Continue to Prepare →" }).waitFor();
  await page.getByRole("link", { name: "View extraction job →" }).waitFor();
  await openLineage();
  await lineage.getByText("registered-extraction", { exact: true }).waitFor();
  await closeLineage();
  await tools.getByRole("link", { name: "Continue to Prepare →" }).click();
  await build.waitFor();
  for (const [stage, next] of [
    ["prepare", "Model"],
    ["model", "Train"],
    ["train", "Evaluate"],
    ["evaluate", "Register"],
    ["register", null],
  ]) {
    await page.goto(root + "/" + stage);
    await page.locator(".flow").waitFor();
    await page
      .locator(".flow [aria-current=step]")
      .filter({ hasText: new RegExp(stage, "i") })
      .waitFor();
    assert.equal(
      await page
        .locator("details > summary")
        .filter({ hasText: /^Data lineage$/ })
        .count(),
      0,
    );
    if (next)
      assert.ok(
        await tools.getByRole("button", { name: "Continue to " + next + " →" }).isDisabled(),
      );
    else assert.equal(await tools.locator(".primary").count(), 0);
    await openLineage();
    await lineage.getByText("registered-extraction", { exact: true }).waitFor();
    await closeLineage();
    await page.setViewportSize({ width: 320, height: 844 });
    await menu.click();
    const bounds = await tools.locator(".experiment-menu").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320, "Actions fit on " + stage);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  assert.equal(writes.length, 2, "Only explicit builds should submit jobs");
  await menu.click();
  await tools.getByRole("button", { name: "Duplicate" }).click();
  await page.getByRole("button", { name: "Create copy" }).click();
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: study.name + " copy" })
    .waitFor();
  assert.equal(writes[2].copied_from, study.id);
  assert.equal(writes[2].reuse_job, study.reuse_job);
  assert.deepEqual(writes[2].streams, study.streams);
  await page.goto(root + "/prepare");
  await build.waitFor();
  await menu.click();
  await tools.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Experiment name").fill("Renamed during preparation");
  await page.getByRole("button", { name: "Save name" }).click();
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Renamed during preparation" })
    .waitFor();
  assert.equal(page.url(), root + "/prepare");
  assert.equal(writes.length, 4);
  source.dataset = "Generated signs for model review";
  await reviewDatasetChanges(page, root, study);
  assert.equal(writes.length, 4, "Model drafts must never submit a job");
  console.log(
    "Prepare layout, optional preview, direct and linked builds, lineage and sizing passed.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => app.httpServer.close(resolve));
}
