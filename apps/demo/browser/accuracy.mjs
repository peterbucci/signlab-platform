import { json } from "node:stream/consumers";

import { expected, sweep } from "../benchmark/synthetic.mjs";
import { check, start } from "./checks.mjs";

// Always replay the same landmark motion, regardless of the requested sign. The
// known answers verify scoring and wiring. These are not human accuracy data.
async function signOnce(page, ids, attempt) {
  const cue = page.getByTestId("cue");
  await cue.filter({ hasText: "Sign now" }).waitFor({ timeout: 18000 });
  const prompt = (await page.getByTestId("prompt").innerText()).trim();
  await page.evaluate((hands) => {
    window.__probe.sweep = hands;
  }, sweep);
  await page.waitForFunction((id) => window.__probe.result?.requestId === id, attempt);
  const result = await page.evaluate(() => window.__probe.result);
  const decisions = result.comparisons ?? [
    { modelId: result.bundle.id, decision: result.decision },
  ];
  check(
    result.backend === "wasm" &&
      decisions.length === ids.length &&
      ids.every((id) => {
        const decision = decisions.find((row) => row.modelId === id)?.decision;
        return decision?.kind === "target" && decision.label === expected[id].label.toLowerCase();
      }),
    "demo.accuracy.inference",
  );
  await cue.filter({ hasText: "Get ready" }).waitFor();
  return prompt;
}

async function verifySummary(page, ids, prompts, full) {
  const table = page.getByRole("table", { name: "Model accuracy" });
  await table.waitFor({ timeout: 20000 });
  const rows = await table.getByRole("row").allInnerTexts();
  check(rows.length === ids.length + 1, "demo.accuracy.rows");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByText("Download summary", { exact: true }).click(),
  ]);
  const report = await json(await download.createReadStream());
  check(
    report.format === "signlab-guided-accuracy/1" &&
      report.complete === full &&
      report.attempts === prompts.length &&
      report.controls === (full ? 10 : 0) &&
      report.finalizationToPresentationMs.count === prompts.length &&
      report.finalizationToPresentationMs.p95 > 0 &&
      report.frames.processed >= sweep.length * prompts.length &&
      report.frames.processedFps > 0 &&
      report.frames.pending >= 0 &&
      report.models.length === ids.length,
    "demo.accuracy.summary",
  );
  for (const id of ids) {
    const correct = prompts.filter((prompt) => prompt === expected[id].label).length;
    const model = report.models.find((row) => row.modelId === id);
    check(
      model?.correct === correct &&
        model.wrong === prompts.length - correct &&
        model.missed === 0 &&
        model.extra === 0 &&
        model.falseActivations === 0,
      "demo.accuracy.scoring",
    );
    const percent = (correct * 100) / prompts.length;
    const row = table.getByRole("row").filter({ hasText: expected[id].name });
    check(
      (await row.getByRole("cell").first().innerText()) === percent + "%",
      "demo.accuracy.visible",
    );
  }
}

export async function exerciseAccuracy({ page, traffic, step, ids, full }) {
  step("guided test with synthetic input");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Accuracy", exact: true })
    .click();
  await page.waitForURL("**/#/accuracy");
  await start(page, 1);
  await page.getByRole("button", { name: "Begin test" }).click();
  const requests = traffic.requests;
  await page.context().setOffline(true);
  const prompts = [];
  for (let index = 0; index < (full ? 50 : 1); index++) {
    step("synthetic guided prompt " + (index + 1));
    prompts.push(await signOnce(page, ids, index));
  }
  step("guided test summary and camera release");
  if (full) {
    for (const sign of ["Hello", "No", "Please", "Thank you", "Yes"]) {
      check(prompts.filter((p) => p === sign).length === 10, "demo.accuracy.prompts");
    }
  } else await page.getByRole("button", { name: "End test" }).click();
  await verifySummary(page, ids, prompts, full);
  await page.waitForFunction(
    () =>
      !window.__probe.active.size && window.__camera.tracks.every((t) => t.readyState === "ended"),
  );
  check(await page.evaluate(() => !window.__probe.failures), "demo.accuracy.worker");
  check(requests === traffic.requests, "demo.accuracy.network");
  console.log("PASS guided scoring with " + prompts.length + " repeated synthetic sweep(s).");
}
