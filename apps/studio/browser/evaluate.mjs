// Only invoked inside the isolated Compose test project. Real inference, separate generated groups.
import { chromium } from "playwright";
import { createInterface } from "node:readline";

import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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
const link = (name) => page.getByRole("link", { name, exact: true }).click();
const start = async () => {
  await page.getByRole("checkbox", { name: "Approve this generated independent protocol" }).check();
  const res = page.waitForResponse(
    (r) => r.url().endsWith("/evaluate") && r.request().method() === "POST",
  );
  await btn("Freeze and evaluate").click();
  const response = await res;
  assert.equal(response.status(), 202, "freeze rejected " + (await response.text()));
  return {
    job: await response.json(),
    body: response.request().postDataJSON(),
    key: response.request().headers()["idempotency-key"],
  };
};
const progress = () => page.getByRole("progressbar", { name: "Scored recordings" }).waitFor();
const report = () => title("Independent report").waitFor({ timeout: 90000 });
try {
  await page.goto(root + "/#experiments");
  await page.getByLabel("Pairing code").fill(await next());
  await btn("Connect Studio").click();
  await title("Experiments").waitFor();
  await page.getByRole("link", { name: "Desktop motion study", exact: true }).waitFor();
  const original = (await api("experiments")).find((r) => r.name === "Desktop motion study");
  const url = root + "/#experiments/" + original.experiment_id;
  const path = "experiments/" + original.id;
  const first = (await api(path + "/train")).runs[0];
  const endpoint = path + "/evaluate";
  const outsider = await browser.newContext();
  assert.equal(
    (
      await outsider.request.get(root + "/monitor/" + endpoint, {
        headers: { "Sec-Fetch-Site": "same-origin" },
      })
    ).status(),
    401,
  );
  await outsider.close();
  await page.goto(url + "/train");
  await link("Continue to Evaluate →");
  await page.getByText("Review frozen inputs").click();
  await shot("39-evaluation-freeze");
  await signal("STOP");
  const a = await start();
  assert.equal((await api(endpoint, a.body, 202, a.key)).job_id, a.job.job_id);
  for (const body of [
    { purpose: "validation" },
    { cohort: "train" },
    { protocol: "0".repeat(64) },
    { plan: "0".repeat(64) },
    { labels: a.body.labels.toReversed() },
  ])
    await api(endpoint, { ...a.body, ...body }, 422);
  await api(endpoint, { ...a.body, checkpoint: "0".repeat(64) }, 409);
  await signal("CRASH");
  await progress();
  await shot("40-evaluation-running");
  await page.reload();
  await progress();
  await signal("START");
  await report();
  const originalEntry = (await api(endpoint)).entries[0];
  assert.equal(originalEntry.job.attempts, 2);
  assert.equal(originalEntry.selection.run, first.job.run_id);
  assert.equal(originalEntry.selection.checkpoint, first.result.checkpoint);
  assert.ok(originalEntry.evaluation_id);
  await shot("41-evaluation-report");
  await signal("STOP");
  await start();
  await signal("CANCEL");
  await progress();
  await btn("Cancel job").click();
  await btn("Confirm cancellation").click();
  await page.getByText(/No report published/).waitFor();
  await shot("42-evaluation-cancel");
  await start();
  await signal("SCORE_ERROR");
  await page.getByRole("button", { name: /^Failed ·/ }).waitFor();
  const after = (await api(endpoint)).entries;
  assert.deepEqual(
    after.map((e) => e.job.status),
    ["failed", "cancelled", "succeeded"],
  );
  assert.deepEqual(after[2], originalEntry);
  assert.ok(after.slice(0, 2).every((e) => !e.report && !e.evaluation_id));
  await signal("START");
  await link("Experiment overview");
  await page.getByRole("button", { name: "Experiment actions", exact: true }).click();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page.getByLabel("Experiment name").fill("Independent duplicate");
  await btn("Create copy").click();
  await page
    .getByRole("link", { name: "Experiment overview" })
    .filter({ hasText: "Independent duplicate" })
    .waitFor();
  const fork = (await api("experiments")).find((r) => r.name === "Independent duplicate");
  const copied = "experiments/" + fork.id;
  assert.equal(fork.copied_from, original.id);
  await api(copied + "/evaluate", a.body, 409);
  await page.locator('.flow a[href$="/model"]').click();
  await page.getByLabel("Seeds", { exact: true }).fill("73");
  await btn("Save configuration").click();
  await page.getByText("Saved version 2", { exact: true }).waitFor();
  await link("Continue to Train →");
  await page.getByRole("combobox", { name: "Saved configuration" }).selectOption("2");
  await btn("Start training").click();
  await title("Checkpoint registered").waitFor({ timeout: 90000 });
  await shot("43-evaluation-duplicate");
  const second = (await api(copied + "/train")).runs[0];
  assert.equal(second.seed, 73);
  assert.notEqual(first.job.run_id, second.job.run_id);
  assert.notEqual(first.result.checkpoint, second.result.checkpoint);
  for (const key of ["stream_ids", "build", "split", "processed_id", "plan", "architecture"])
    assert.deepEqual(first[key], second[key]);
  await link("Continue to Evaluate →");
  const b = await start();
  assert.equal(b.body.protocol, a.body.protocol);
  await report();
  await signal("RESTART");
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") writes++;
  });
  await page.reload();
  await report();
  const all = (await api(copied + "/evaluate")).entries;
  const entry = all.find((e) => e.job.job_id === b.job.job_id);
  assert.equal(all.length, 2);
  assert.deepEqual(
    all.find((e) => e.job.job_id === a.job.job_id),
    originalEntry,
  );
  assert.equal(entry.report.tensor, originalEntry.report.tensor);
  assert.notEqual(entry.evaluation_id, originalEntry.evaluation_id);
  await page
    .getByRole("combobox", { name: /Matching protocol/ })
    .selectOption(originalEntry.evaluation_id);
  await page.getByText("Saved results · No new inference").waitFor();
  await shot("44-evaluation-comparison");
  await page.getByText("Report and checkpoint lineage").click();
  await shot("45-evaluation-lineage");
  await page.getByText("Report and checkpoint lineage").click();
  const download = page.waitForEvent("download");
  await btn("Export generated aggregates").click();
  const exported = JSON.parse(await readFile(await (await download).path(), "utf8"));
  assert.deepEqual(exported.metrics, entry.report.metrics);
  assert.deepEqual(Object.keys(exported).sort(), [
    "architecture",
    "cohort",
    "format",
    "labels",
    "metrics",
    "plan",
    "protocol",
    "purpose",
    "seed",
    "timing",
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("46-evaluation-mobile");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Revisit the saved reports through Studio, including the compact navigation.
  await page.getByRole("button", { name: "Open menu" }).click();
  await link("Experiments");
  await page.locator(".item.selected").waitFor();
  assert.equal(await page.locator(".flow").count(), 0);
  await page.getByRole("link", { name: "View results for Independent duplicate" }).click();
  await title("Registration").waitFor();
  assert.equal(await page.locator(".flow a").count(), 7);
  assert.equal(await page.locator('.flow a[aria-current="step"]').count(), 1);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.locator("#nav").getByRole("link", { name: "Experiments", exact: true }).click();
  await page.locator(".item.selected").waitFor();
  await shot("47-studio-mobile");
  await page.setViewportSize({ width: 1440, height: 940 });
  await shot("48-studio-dashboard");
  // Follow the authenticated transitions, including intermediate React commits.
  const sidebar = await page.locator("#side").elementHandle();
  const navigation = await page.evaluateHandle(() => {
    const headings = [];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof Element) {
            const h = node.matches("h1") ? node : node.querySelector("h1");
            if (h) headings.push(h.textContent);
          }
    });
    observer.observe(document.querySelector(".shell"), { childList: true, subtree: true });
    return { headings, observer };
  });
  await link("Jobs & lineage");
  await title("Recent jobs").waitFor();
  await link("Datasets");
  await page.locator(".registryCount").waitFor();
  await link("Model registry");
  for (const saved of [originalEntry, entry]) {
    await page
      .locator(".list-row")
      .filter({ hasText: saved.selection.model_id.slice(0, 8) })
      .click();
    await page
      .getByText(saved.selection.model_id, { exact: true })
      .first()
      .waitFor({ state: "attached" });
  }
  await shot("49-studio-library");
  await link("Compare");
  for (const saved of [originalEntry, entry]) {
    await page
      .locator("label.choice")
      .filter({ hasText: saved.evaluation_id.slice(0, 8) })
      .getByRole("checkbox")
      .check();
  }
  await title("Independent reports").waitFor();
  assert.equal(await page.locator(".compareRows tbody tr").first().locator("td").count(), 2);
  assert.ok(await sidebar.evaluate((el) => el.isConnected));
  assert.equal(await page.locator(".shell > header, .topbar").count(), 0);
  const headings = await navigation.evaluate(({ observer, headings }) => {
    observer.disconnect();
    return headings;
  });
  assert.ok(!headings.includes("Experiments"), "Unexpected dashboard during navigation");
  assert.ok(headings.includes("Compare experiments"));
  await shot("50-studio-comparison");
  await page.goto(root + "/#experiments/" + fork.experiment_id + "/evaluate");
  await link("Continue to Register →");
  // The expanded independent report repeats its identity in its own provenance.
  // Verify the visible registration summary, including the pinned checkpoint.
  const registration = async () => {
    await title("Registration").waitFor();
    await page.getByText("Registered identities", { exact: true }).first().click();
    for (const [label, id] of [
      ["Report", entry.evaluation_id],
      ["Checkpoint", entry.selection.checkpoint_id],
      ["Model", entry.selection.model_id],
    ]) {
      await page
        .getByText(label + " · " + id, { exact: true })
        .filter({ visible: true })
        .waitFor();
    }
  };
  await registration();
  await page.reload();
  await registration();
  await shot("51-studio-registration");
  await link("Jobs & lineage");
  await title("Recent jobs").waitFor();
  // Check the authenticated, populated production frontend. No new requests to run work.
  const studyUrl = "#experiments/" + fork.experiment_id;
  for (const [path, selector] of [
    ["#experiments", ".experiments .item"],
    ["#jobs", ".job-panels"],
    ["#compare", "label.choice"],
    ["#datasets", ".browser-list .resource"],
    ["#library", ".browser-list .resource"],
    ["#camera", ".menuTabs"],
    ["#plans", ".plans .toolbar"],
    ["#results", ".comparison"],
    [studyUrl, 'select[aria-label="Dataset version"]'],
    [studyUrl + "/extract", ".units"],
    [studyUrl + "/prepare", ".prepare-action"],
    [studyUrl + "/model", ".architecture"],
    [studyUrl + "/train", ".fit-curves"],
    [studyUrl + "/evaluate", ".score-pair"],
    [studyUrl + "/register", ".registration .counts"],
  ]) {
    await page.goto(root + "/" + path);
    await page.locator(selector).first().waitFor();
    for (const [width, height] of [
      [1920, 1080],
      [1440, 900],
      [1280, 800],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height });
      const size = await page.evaluate(() => {
        const flow = document.querySelector(".flow");
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          steps: flow?.children.length,
          current: flow?.querySelectorAll("[aria-current=step]").length,
          height: flow?.getBoundingClientRect().height,
          charts: document.querySelector(".fit-curves")?.getBoundingClientRect().width,
        };
      });
      assert.ok(!size.overflow, path + " overflow at " + width);
      if (path.startsWith(studyUrl)) {
        assert.equal(size.steps, 7);
        assert.equal(size.current, 1);
        assert.ok(size.height < 80, path + " stage height at " + width);
      }
      if (size.charts) assert.ok(size.charts > width * 0.45, "Learning curve area at " + width);
    }
  }
  console.log("Checked 15 populated Studio views at four desktop sizes");
  assert.equal(writes, 0);
  assert.equal((await api(copied + "/evaluate")).entries.length, 2);
  assert.deepEqual(errors, []);
  for (const e of [originalEntry, entry]) {
    const m = e.report.metrics;
    assert.equal(
      m.confusion.flat().reduce((a, b) => a + b, 0),
      20,
    );
    assert.equal(m.accuracy, m.confusion.reduce((acc, row, i) => acc + row[i], 0) / 20);
    console.log("Evaluation evidence", JSON.stringify(e));
  }
  console.log(
    "Verified original and duplicate",
    JSON.stringify({
      stream: first.stream_ids,
      processed: first.processed_id,
      build: first.build,
      source: first.source,
      training: [first, second].map((r) => ({
        id: r.job.run_id,
        seed: r.seed,
        epochs: r.attempts[0].epochs,
      })),
    }),
  );
} catch (e) {
  console.log(
    "Last screen",
    (
      await page
        .locator("main.research")
        .innerText({ timeout: 2500 })
        .catch(() => "")
    ).slice(0, 1250),
  );
  throw e;
} finally {
  await browser.close();
  process.stdin.destroy();
}
