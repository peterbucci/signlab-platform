import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// Use the generated experiment and intercepted monitor routes from prepare-layout.
export async function reviewDatasetChanges(page, root, study) {
  const load = async (file) =>
    JSON.parse(
      await readFile(
        new URL("../../../packages/contracts/features/" + file + ".json", import.meta.url),
        "utf8",
      ),
    );
  const plans = await load("presets");
  const layouts = await load("layouts");
  const h = "a".repeat(64);
  const binding = {
    processed_id: "3fd8252a-2ef7-4e58-9fea-482333c67035",
    dataset_version: h,
    output_sha256: h,
    split: h,
    order: h,
    eligible_sha256: h,
    sources: h,
    code: h,
    adapter: h,
    permission: h,
    statistics: null,
    dtype: "float32-le",
    label_order: ["hello", "no", "please", "thank you", "yes"],
    features: {
      ...layouts.A,
      primary: plans.A.primary,
      max_gap_us: plans.A.max_gap_us,
      max_age_us: plans.A.max_age_us,
      requires_mask: false,
    },
  };
  const options = {
    architecture: { id: "gru-v1", width: 80, depth: 2, dropout: 0.2 },
    training: {
      optimizer: "adam",
      learning_rate: 0.0003,
      batch_size: 32,
      patience: 8,
      monitor: "val_accuracy",
      threads: 1,
      epochs: 12,
      seeds: [7, 11],
    },
  };
  const version = {
    id: "saved",
    ordinal: 1,
    sha256: h,
    job: "saved-build",
    processed_id: "old-data",
    options,
  };
  const model = {
    binding,
    job: "current-build",
    fingerprint: h,
    train: 15,
    validation: 5,
    problem: null,
    history: [version],
  };
  const build = (job_id, processed_id, key, train) => ({
    job: { job_id, handler: "build", status: "succeeded" },
    processed_id,
    recipe: plans[key],
    digest: layouts[key].plan_sha256,
    summary: {
      pins: {
        train,
        validation: 5,
        eligible: Array.from({ length: train + 5 }, (_, i) => i),
        split: h,
        order: h,
        code: h,
        adapter: h,
      },
      output: { sha256: processed_id === "old-data" ? "b".repeat(64) : h },
    },
  });
  const prior = build(version.job, version.processed_id, "A", 14);
  let builds = [build(model.job, binding.processed_id, "A", 15), prior];
  const writes = [];
  let reads = 0;
  study.preparing = "registered";
  await page.route("**/monitor/experiments/*/prepare", (route) => {
    reads++;
    return route.fulfill({ json: builds });
  });
  await page.route("**/monitor/experiments/*/model", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: model });
    const body = route.request().postDataJSON();
    writes.push(body);
    const next = {
      ...version,
      id: "configuration-" + (body.previous + 1),
      ordinal: body.previous + 1,
      job: body.job,
      processed_id: body.processed_id,
      options: { architecture: body.architecture, training: body.training },
    };
    model.history.unshift(next);
    return route.fulfill({ json: { id: next.id, ordinal: next.ordinal } });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const lineage = page.getByRole("dialog", { name: "Data lineage" });
  const changes = lineage.getByText("Compare datasets", { exact: true });
  const openLineage = async () => {
    await button("Experiment actions").click();
    await button("Data lineage").click();
    await lineage.waitFor();
  };
  const closeLineage = () => lineage.getByRole("button", { name: "Close" }).click();
  const arch = page.getByRole("combobox", { name: "Model architecture" });
  const save = button("Save configuration");
  const create = button("New configuration");
  await page.goto(root + "/model");
  await page.getByText("Draft from version 1").waitFor();
  assert.equal(await button("Reuse model settings").count(), 0);
  assert.equal(await page.getByText(/Different dataset|Compare datasets/).count(), 0);
  assert.ok(await button("Continue to Train →").isDisabled());
  await page.locator(".architecture-summary").getByText("30 time steps × 126 features").waitFor();
  const tools = page.locator(".heading .stage-tools");
  const card = page.getByRole("region", { name: "Training data", exact: true });
  await card.getByText("Generated signs for model review", { exact: true }).waitFor();
  assert.ok(await card.getByRole("img", { name: "Prepared data verified" }).isVisible());
  assert.deepEqual(await card.locator(".counts strong").allTextContents(), ["15", "5", "5"]);
  await card.getByText("Single hand · Position and velocity").waitFor();
  await card.getByText("Hello · No · Please · Thank you · Yes").waitFor();
  const technical = card.getByText("Technical details", { exact: true });
  const processed = card.getByText(binding.processed_id, { exact: true });
  assert.ok(!(await processed.isVisible()));
  await technical.click();
  await processed.waitFor();
  const idRow = card.locator(".processed-id");
  const copy = idRow.getByRole("button", { name: "Copy", exact: true });
  const tooltip = () => idRow.evaluate((row) => getComputedStyle(row, "::after").content);
  await page.keyboard.press("Tab");
  assert.ok((await tooltip()).includes(binding.processed_id));
  await page.keyboard.press("Shift+Tab");
  await processed.hover();
  assert.ok((await tooltip()).includes(binding.processed_id));
  const copied = await copy.evaluate((button) => {
    let text;
    navigator.clipboard.writeText = async (value) => {
      text = value;
    };
    try {
      button.click();
      return text;
    } finally {
      delete navigator.clipboard.writeText;
    }
  });
  assert.equal(copied, binding.processed_id);
  await idRow.getByText("Copied", { exact: true }).waitFor();
  await card.getByText("Plan A · Corrected v2").waitFor();
  await card.getByText("30 time steps × 126 features").waitFor();
  await card.getByText("Feature order · 126 channels").click();
  assert.deepEqual(await card.locator("li code").allTextContents(), binding.features.channels);
  assert.equal(await card.getByText("Input lineage").count(), 0);
  await openLineage();
  await lineage.getByText("Input lineage", { exact: true }).click();
  await lineage.getByText(model.job, { exact: true }).waitFor();
  await lineage.getByText(binding.processed_id, { exact: true }).waitFor();
  await lineage.getByText("Model configuration · Based on version 1").waitFor();
  assert.equal(reads, 0);
  await changes.click();
  await lineage.getByText(/Clip 20 is now included/).waitFor();
  const table = lineage.getByRole("table", { name: "Prepared dataset changes" });
  assert.deepEqual(await table.locator("td").allTextContents(), ["14", "15"]);
  await closeLineage();
  assert.equal(await tools.getByRole("button", { name: "Save configuration" }).count(), 1);
  const training = page.getByRole("group", { name: "Training settings", exact: true });
  assert.ok(await training.getByLabel("Epoch limit").isEnabled());
  const more = page.locator("summary").filter({ hasText: "Additional training settings" });
  const rate = page.getByText("0.0003", { exact: true });
  assert.ok(!(await rate.isVisible()));
  await more.click();
  await rate.waitFor();
  await page.getByText("Adam", { exact: true }).waitFor();
  await page.getByText("32 clips", { exact: true }).waitFor();
  await page.getByText("8 epochs", { exact: true }).waitFor();
  assert.equal(reads, 1);
  assert.ok((await save.isEnabled()) && (await arch.isEnabled()));
  await button("Edit architecture").click();
  const widthField = page.getByLabel("Width", { exact: true });
  assert.ok(await widthField.isEnabled());
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  for (const width of [1440, 1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(
      await idRow.evaluate((row) =>
        [...row.querySelectorAll("dt, code, button")].every(
          (el) => el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight),
        ),
      ),
    );
    if (width === 1024) {
      assert.ok(
        await processed.evaluate(
          (el) =>
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth &&
            getComputedStyle(el).textOverflow === "ellipsis",
        ),
      );
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await technical.click();
  await more.click();
  await create.click();
  assert.equal(await button("Edit architecture").count(), 0);
  assert.equal(await arch.inputValue(), "dense-459-v1");
  assert.equal(await page.getByLabel("Seeds").inputValue(), "42");
  assert.equal(await page.getByLabel("Epoch limit").inputValue(), "30");
  assert.ok(await save.isEnabled());
  const descriptions = new Set();
  const count = await arch.locator("option").count();
  for (let index = 0; index < count; index++) {
    await arch.selectOption({ index });
    const description = await page.locator("#architecture-description").innerText();
    assert.ok(description.trim());
    assert.doesNotMatch(description, /fixed|research run/i);
    descriptions.add(description);
    assert.equal(await page.getByText("Architecture details", { exact: true }).count(), 0);
  }
  assert.equal(descriptions.size, count);
  await arch.selectOption("dense-459-v1");
  await button("Select GRU version 1").click();
  await page.getByText("Draft from version 1").waitFor();
  assert.equal(await arch.inputValue(), "gru-v1");
  const edit = button("Edit architecture");
  assert.equal(await edit.getAttribute("aria-expanded"), "false");
  await edit.click();
  assert.ok(await widthField.isEnabled());
  assert.equal(await page.getByLabel("Width", { exact: true }).inputValue(), "80");
  assert.equal(await page.getByLabel("Seeds").inputValue(), "7, 11");
  assert.equal(await page.getByLabel("Epoch limit").inputValue(), "12");
  assert.ok(await button("Continue to Train →").isDisabled());
  assert.equal(writes.length, 0);
  await save.click();
  await page.getByText("Saved version 2").waitFor();
  assert.deepEqual(writes, [
    { ...options, job: model.job, processed_id: binding.processed_id, previous: 1, fingerprint: h },
  ]);
  await openLineage();
  assert.equal(await changes.count(), 0);
  await closeLineage();
  assert.ok(await save.isDisabled());
  assert.ok(await tools.getByRole("link", { name: "Continue to Train →" }).isVisible());
  await training.getByLabel("Seeds").fill("7, 7");
  assert.ok(await save.isDisabled());
  await training.getByLabel("Seeds").fill("7, 11, 13");
  assert.ok(await save.isEnabled());
  assert.ok(await button("Continue to Train →").isDisabled());
  await training.getByLabel("Seeds").fill("7, 11");
  assert.ok(await save.isDisabled());
  await arch.selectOption("transformer-v1");
  await edit.click();
  const heads = page.getByLabel("Attention heads");
  await heads.fill("3");
  assert.equal(await heads.getAttribute("aria-invalid"), "true");
  assert.ok(await save.isDisabled());
  await edit.click();
  await page
    .getByRole("alert")
    .filter({ hasText: /divisible/ })
    .waitFor();
  await edit.click();
  assert.equal(await heads.inputValue(), "3");
  await button("Reset to defaults").click();
  assert.equal(await heads.inputValue(), "4");
  await arch.selectOption("cnn-transformer-v1");
  await page.getByRole("heading", { name: "1D CNN + Transformer settings" }).waitFor();
  await page.getByLabel("Dropout").fill("0.25");
  await page.getByText(/Randomly sets 25%/).waitFor();
  await arch.selectOption("mamba-v1");
  const stateSize = page.getByLabel("State size", { exact: true });
  await stateSize.fill("12");
  await edit.click();
  assert.ok(!(await stateSize.isVisible()));
  await edit.click();
  assert.equal(await stateSize.inputValue(), "12");
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  for (const width of [1920, 1440, 1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const configurations = page.getByRole("region", { name: "Model configurations" });
  await create.click();
  await button("Keep editing").click();
  assert.equal(await stateSize.inputValue(), "12");
  await save.click();
  await page.getByText("Saved version 3").waitFor();
  const active = configurations.locator('[aria-current="true"]');
  await active.getByText("Mamba", { exact: true }).waitFor();
  // Expanding the editor and resolving an identical configuration should keep the picker in place.
  for (const width of [1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 960 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const picker = await configurations.boundingBox();
    const data = await card.boundingBox();
    assert.equal(picker.x, data.x);
    assert.ok(picker.y >= data.y + data.height);
    await edit.click();
    await stateSize.waitFor();
    assert.deepEqual(await configurations.boundingBox(), picker);
    await button("Select GRU version 1").click();
    await page.getByText("Saved version 2").waitFor();
    await active.getByText("· v2").waitFor();
    assert.deepEqual(await configurations.boundingBox(), picker);
    await button("Select Mamba version 3").click();
    await edit.waitFor();
    assert.deepEqual(await configurations.boundingBox(), picker);
  }
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.evaluate(() => window.scrollTo(0, 200));
  const scrolledPicker = await configurations.boundingBox();
  await button("Select GRU version 1").click();
  await page.getByText("Saved version 2").waitFor();
  assert.deepEqual(await configurations.boundingBox(), scrolledPicker);
  await page.setViewportSize({ width: 1280, height: 900 });
  await active.getByText("GRU", { exact: true }).waitFor();
  await page.getByText("Saved version 2").waitFor();
  assert.equal(await arch.inputValue(), "gru-v1");
  assert.ok(await save.isDisabled());
  await openLineage();
  await lineage.getByText("Model configuration · Version 2").click();
  await lineage.getByText("configuration-2", { exact: true }).waitFor();
  await closeLineage();
  // Train must keep the next submission independent of the run being inspected.
  const submissions = [];
  const trainPath = "**/monitor/experiments/*/train";
  await page.route(trainPath, (route) => {
    if (route.request().method() === "POST") {
      submissions.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { schedule: "next" } });
    }
    return route.fulfill({
      json: {
        dataset: { name: "Five signs development", origin: "synthetic" },
        runs: [
          {
            ordinal: 3,
            seed: 7,
            architecture: "mamba-v1",
            origin: "synthetic",
            job: { job_id: "past", run_id: "test-run", status: "cancelled" },
            total: 12,
            attempts: [
              {
                id: "attempt",
                ordinal: 1,
                outcome: "cancelled",
                epochs: [
                  {
                    epoch: 1,
                    best: 1,
                    loss: 1.1,
                    val_loss: 1.2,
                    accuracy: 0.4,
                    val_accuracy: 0.33,
                  },
                ],
              },
            ],
            stream_ids: [],
          },
        ],
      },
    });
  });
  await tools.getByRole("link", { name: "Continue to Train →" }).click();
  const trainingChoice = page.getByRole("combobox", { name: "Saved configuration" });
  assert.equal(await trainingChoice.inputValue(), "2");
  const setup = page.getByRole("region", { name: "Training setup" });
  const start = tools.getByRole("button", { name: "Start training" });
  assert.ok(await start.isEnabled());
  assert.deepEqual(await setup.locator(".setup-summary dd").allTextContents(), [
    "12",
    "7, 11",
    "2",
  ]);
  await card.getByText("Five signs development").waitFor();
  await card.getByText(/Synthetic data/).waitFor();
  assert.deepEqual(await card.locator(".counts strong").allTextContents(), ["15", "5", "5"]);
  assert.equal(await card.getByText("Processed dataset ID").count(), 0);
  assert.ok(!(await setup.getByText("Adam", { exact: true }).isVisible()));
  await setup.getByText("Training settings", { exact: true }).click();
  await setup.getByText("Adam", { exact: true }).waitFor();
  await technical.click();
  await card.getByText("30 time steps × 126 features").waitFor();
  await openLineage();
  await lineage.getByText("Input lineage").click();
  await lineage.getByText(binding.processed_id).waitFor();
  await lineage.getByText("Grouped split").waitFor();
  await closeLineage();
  const curves = page.locator(".fit-curves");
  await curves.waitFor();
  for (const width of [1920, 1440, 1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width >= 1024) {
      const left = await setup.boundingBox();
      const right = await card.boundingBox();
      assert.ok(
        (await curves.boundingBox()).width > width * 0.45,
        "Learning curve area at " + width,
      );
      assert.equal(left.y, right.y);
      assert.ok(left.x + left.width < right.x);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: /Mamba · Seed 7/ }).click();
  assert.equal(await trainingChoice.inputValue(), "2");
  assert.equal(submissions.length, 0);
  await start.click();
  await start.waitFor();
  assert.deepEqual(submissions, [
    { ordinal: 2, configuration_id: "configuration-2", sha256: h, build: model.job },
  ]);
  await page.unroute(trainPath);
  await page.goto(root + "/model");
  await page.getByText("Saved version 2").waitFor();
  await create.click();
  assert.equal(await arch.inputValue(), "dense-459-v1");
  assert.equal(await training.getByLabel("Seeds").inputValue(), "42");
  assert.equal(await training.getByLabel("Epoch limit").inputValue(), "30");
  assert.equal(await active.count(), 0);
  await training.getByLabel("Seeds").fill("8");
  await button("Select GRU version 2").click();
  await button("Discard changes").click();
  await page.getByText("Saved version 2").waitFor();
  await button("Select GRU version 1").click();
  await page.getByText("Saved version 2").waitFor();
  assert.equal(await button("Use version 2").count(), 0);
  assert.ok(await save.isDisabled());
  assert.equal(writes.length, 2);
  await training.getByLabel("Seeds").fill("19");
  await page.getByText("Draft from version 2").waitFor();
  await save.click();
  await page.getByText("Saved version 4").waitFor();
  assert.equal(writes[2].previous, 3);
  assert.deepEqual(writes[2].training.seeds, [19]);
  await button("Select GRU version 1").click();
  builds = [builds[0]];
  await openLineage();
  await changes.click();
  await page.getByText(/Both builds must be in recent/).waitFor();
  assert.equal(await table.count(), 0);
  await closeLineage();
  model.history = [
    { ...version, options: { ...options, training: { ...options.training, batch_size: 8 } } },
  ];
  await page.reload();
  await page.getByText(/Cannot load these settings for training/).waitFor();
  assert.ok(await save.isDisabled());
  assert.ok(await arch.isDisabled());
  model.history = [version];
  model.binding = null;
  model.problem = "Historical live v1 uses different centering.";
  builds = [build(model.job, "other-data", "v1", 14), prior];
  await page.reload();
  await page.getByText("Viewing version 1").waitFor();
  assert.ok(await arch.isDisabled());
  assert.ok(await training.getByLabel("Seeds").isDisabled());
  await button("View architecture settings").click();
  assert.ok(await widthField.isDisabled());
  await openLineage();
  await changes.click();
  await table.getByText(/historical centering/).waitFor();
  await closeLineage();
  assert.equal(await page.getByRole("img", { name: "Prepared data verified" }).count(), 0);
  assert.equal(await technical.count(), 0);
  assert.ok(await save.isDisabled());
  model.job = null;
  await page.reload();
  await page.getByText("Viewing version 1").waitFor();
  await openLineage();
  assert.equal(await changes.count(), 0);
  await closeLineage();
  assert.equal(writes.length, 3);
  console.log(
    "Model editing, configuration saves, training setup and independent run selection passed.",
  );
}
