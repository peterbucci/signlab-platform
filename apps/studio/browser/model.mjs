import { createRequire } from "node:module";
import assert from "node:assert/strict";

// Same paired browser, registered raw streams, cache hit and live PostgreSQL as Prepare.
export async function reviewModel({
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
}) {
  const path = "experiments/" + revision.id + "/model";
  const initial = await api(path);
  console.log("Model input", initial.problem ?? initial.binding?.processed_id);
  assert.equal(initial.problem, null);
  assert.equal(initial.binding.processed_id, hit.processed_id);
  assert.equal(initial.binding.output_sha256, hit.summary.output.sha256);
  assert.equal(initial.binding.split, hit.summary.pins.split);
  assert.equal(initial.binding.order, hit.summary.pins.order);
  assert.deepEqual([initial.train, initial.validation], [15, 5]);
  assert.deepEqual(initial.history, []);
  const arch = page.getByRole("combobox", { name: "Architecture" });
  const seeds = page.getByLabel("Seeds", { exact: true });
  const saved = async (n) => page.getByText("Saved version " + n, { exact: true }).waitFor();
  const save = async (n) => {
    await click("Save configuration");
    await saved(n);
  };
  const withoutSave = async () => assert.ok(await btn("Save configuration").isDisabled());
  const requests = [];
  page.on("request", (r) => {
    if (r.url().includes("/monitor/") || r.url().includes("GridResults")) requests.push(r.method());
  });
  await nav("Continue to Model →");
  await title("Training data").waitFor();
  await page.getByText("Five signs development", { exact: true }).waitFor();
  assert.equal(await arch.inputValue(), "dense-459-v1");
  const summary = page.locator(".architecture-summary");
  await summary.getByText("30 time steps × 126 features").waitFor();
  await summary.getByText("5 signs").waitFor();
  await summary.getByText("34,054").waitFor();
  await shot("21-model-input");
  const start = requests.length;
  await seeds.fill("42,42");
  await withoutSave();
  await seeds.fill("42, 43, 44");
  await page.getByLabel("Epoch limit").fill("12");
  assert.equal(requests.length, start);
  await save(1);
  await page.reload();
  await saved(1);
  assert.equal(await seeds.inputValue(), "42, 43, 44");
  assert.equal(await page.getByLabel("Epoch limit").inputValue(), "12");
  await withoutSave();
  await shot("22-model-saved");
  const originalHistory = (await api(path)).history;
  assert.equal(originalHistory.length, 1);
  const first = originalHistory[0];
  assert.equal(first.options.architecture.id, "dense-459-v1");
  const body = {
    ...first.options,
    previous: 0,
    job: initial.job,
    processed_id: hit.processed_id,
    fingerprint: initial.fingerprint,
  };
  assert.deepEqual(await api(path, body), { id: first.id, ordinal: 1 });
  await api(path, { ...body, architecture: { id: "mamba" } }, 422);
  await api(path, { ...body, architecture: { id: "dense-459-v1", width: 128 } }, 422);
  await api(path, { ...body, training: { ...body.training, optimizer: "sgd" } }, 422);
  await api(path, { ...body, architecture: { id: "gru-v1" } }, 409);
  await api(path, { ...body, previous: 1, fingerprint: "0".repeat(64) }, 409);
  await api(path, { ...body, previous: 1, processed_id: revision.id }, 409);
  await nav("Experiment overview");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Desktop motion study" })
    .waitFor();
  await page.getByRole("button", { name: "Experiment actions", exact: true }).click();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page.getByLabel("Experiment name").fill("Model branch");
  await click("Create copy");
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Model branch" })
    .waitFor();
  await page.locator('.flow a[href$="/model"]').click();
  await saved(1);
  const copy = (await api("experiments")).find((r) => r.name === "Model branch");
  const fork = () => api("experiments/" + copy.id + "/model");
  assert.deepEqual((await fork()).binding, initial.binding);
  assert.deepEqual((await fork()).history, [{ ...first, inherited: true }]);
  await seeds.fill("7");
  await save(2);
  await shot("23-model-copy");
  await arch.selectOption("transformer-v1");
  await click("Edit architecture");
  await page.getByLabel("Attention heads").fill("3");
  await summary.getByText("—").waitFor();
  await withoutSave();
  await click("Reset to defaults");
  assert.equal(await page.getByLabel("Attention heads").inputValue(), "4");
  await page.getByLabel("Attention heads").fill("3");
  await shot("24-model-invalid");
  await page.reload();
  await saved(2);
  assert.equal(await seeds.inputValue(), "7");
  assert.equal(await arch.inputValue(), "dense-459-v1");
  let version = 2;
  for (const id of [
    "tcn-439-v1",
    "lstm-417-v1",
    "gru-v1",
    "transformer-v1",
    "cnn-transformer-v1",
    "mamba-v1",
  ]) {
    await arch.selectOption(id);
    await save(++version);
    assert.equal((await fork()).history[0].options.architecture.id, id);
  }
  await click("Edit architecture");
  await page.getByLabel("State size", { exact: true }).fill("12");
  await save(++version);
  await page.reload();
  await saved(version);
  await click("Edit architecture");
  assert.equal(await page.getByLabel("State size", { exact: true }).inputValue(), "12");
  await shot("25-model-mamba");
  await click("Select Dense + Attention version 1");
  await saved(1);
  await withoutSave();
  assert.equal(await seeds.inputValue(), "42, 43, 44");
  await page.getByText(/Reads each frame independently/).waitFor();
  await shot("26-model-history");
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(
    await page.evaluate(async () => (await window.axe.run()).violations.map((v) => v.id)),
    [],
  );
  await page.reload();
  await saved(1);
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const output = summary.getByText("5 signs");
    assert.ok(
      await output.evaluate(
        (el) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1,
      ),
    );
    if (width === 390) await shot("27-model-mobile");
  }
  await page.setViewportSize({ width: 1320, height: 960 });
  const history = (await fork()).history;
  assert.equal(history.length, version);
  assert.equal(new Set(history.map((v) => v.id)).size, version);
  assert.equal(new Set(history.map((v) => v.options.architecture.id)).size, 7);
  assert.ok(history.every((v) => v.processed_id === hit.processed_id && v.job === initial.job));
  assert.deepEqual((await api(path)).history, originalHistory);
  console.log(
    "Model browser verified",
    JSON.stringify({
      id: first.id,
      sha256: first.sha256,
      processed_id: first.processed_id,
      versions: version,
      split: initial.binding.split,
      order: initial.binding.order,
    }),
  );
  await page.goto(original + "/prepare");
  await title("Dataset prepared").waitFor();
  return async () => {
    await nav("Continue to Model →");
    await title("Training data").waitFor();
    assert.equal(await summary.count(), 0);
    await page.getByText(/Historical live v1 uses different centering/).waitFor();
    await click("Experiment actions");
    await click("Data lineage");
    const lineage = page.getByRole("dialog", { name: "Data lineage" });
    await lineage.getByText("Compare datasets", { exact: true }).click();
    await page
      .getByRole("table", { name: "Prepared dataset changes" })
      .getByText(/historical centering/)
      .waitFor();
    await lineage.getByRole("button", { name: "Close" }).click();
    assert.equal(await btn("Reuse model settings").count(), 0);
    await withoutSave();
    await shot("28-model-incompatible");
    const blocked = await api(path);
    assert.equal(blocked.binding, null);
    assert.deepEqual(blocked.history, originalHistory);
    await api(path, { ...body, previous: 1 }, 409);
  };
}
