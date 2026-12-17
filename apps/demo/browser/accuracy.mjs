import { expected, sweep } from "../benchmark/synthetic.mjs";
import { distribution } from "../src/performance/measurements.ts";
import { check, downloadJson, start } from "./checks.mjs";
import { manualPrompts, verifyDiagnostics } from "./manual.mjs";
import { finishBlindReview, pairedPrompts, verifyAnalysis } from "./paired.mjs";
import { verifyReplay } from "./replay.mjs";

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
        return (
          decision?.kind === "target" &&
          decision.label === expected[id].label.toLowerCase() &&
          Math.abs(decision.confidence - expected[id].score) < 1e-5
        );
      }),
    "demo.accuracy.inference",
  );
  await cue.filter({ hasText: "Get ready" }).waitFor();
  return prompt;
}

async function automaticPrompts({ page, ids, step, full }) {
  const prompts = [];
  for (let index = 0; index < (full ? 50 : 1); index++) {
    step("synthetic guided prompt " + (index + 1));
    prompts.push(await signOnce(page, ids, index));
  }
  return { prompts };
}

// Even with diagnostics enabled, the summary must never include individual attempts.
function verifyAggregate({ frames, finalizationToPresentationMs, models, ...summary }) {
  function scalars(record, fields) {
    const keys = fields.split(" ");
    check(
      Object.keys(record).length === keys.length &&
        keys.every(
          (key) =>
            Object.hasOwn(record, key) && (record[key] === null || typeof record[key] !== "object"),
        ),
      "demo.accuracy.privateExport",
    );
  }
  scalars(summary, "format complete attempts controls idleMs movementMs durationMs");
  scalars(frames, "processed processedFps dropped pending");
  scalars(finalizationToPresentationMs, "count median p95 max");
  for (const { bySign, ...model } of models) {
    scalars(model, "modelId correct wrong missed extra falseActivations idle movement");
    check(bySign.length === 5, "demo.accuracy.signs");
    for (const { predictions, ...sign } of bySign) {
      scalars(sign, "gesture attempts correct wrong missed extra");
      scalars(predictions, "hello no please thank_you yes");
    }
  }
}

async function verifySummary(page, ids, prompts, full, extras = 0) {
  const table = page.getByRole("table", { name: "Model accuracy" });
  await table.waitFor({ timeout: 20000 });
  const rows = await table.getByRole("row").allInnerTexts();
  check(rows.length === ids.length + 1, "demo.accuracy.rows");
  const report = await downloadJson(page, "Download summary", "signlab-accuracy.json");
  verifyAggregate(report);
  const answered = prompts.filter(Boolean).length;
  const submissions = answered + extras;
  check(
    report.format === "signlab-guided-accuracy/1" &&
      report.complete === full &&
      report.attempts === prompts.length &&
      report.controls === (full ? 10 : 0) &&
      report.finalizationToPresentationMs.count === submissions &&
      report.finalizationToPresentationMs.p95 > 0 &&
      report.frames.processed >= sweep.length * submissions &&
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
        model.wrong === answered - correct &&
        model.missed === prompts.length - answered &&
        model.extra === extras &&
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
  return report;
}

async function verifyReview(review, ids, count) {
  await review.waitFor();
  const attempt = review.getByRole("combobox", { name: "Attempt", exact: true });
  check((await attempt.getByRole("option").count()) === count, "demo.review.attempts");
  await attempt.selectOption({ index: 0 });
  const slider = review.getByRole("slider", { name: "Review frame" });
  const first = Number(await slider.inputValue());
  await slider.press("ArrowRight");
  check(Number(await slider.inputValue()) === first + 1, "demo.review.keyboard");
  await review.locator("summary").filter({ hasText: "Hand landmarks" }).click();
  const table = review.getByRole("table", { name: "Hand landmarks" });
  check((await table.locator("tbody tr").count()) === 21, "demo.review.xyz");
  const jump = review.getByRole("combobox", { name: "Jump to event" });
  const last = jump.getByRole("option", { name: /Last retained/ }).first();
  await jump.selectOption(await last.getAttribute("value"));
  check(Number(await slider.inputValue()) === first + 9, "demo.review.clipBounds");
  const text = await review.locator(".review-clip").first().innerText();
  check(
    ids.every(
      (id) =>
        text.includes(expected[id].name) &&
        text.includes((expected[id].score * 100).toFixed(1) + "%"),
    ),
    "demo.review.models",
  );
  await review.getByRole("button", { name: "Discard diagnostics" }).click();
  await review.waitFor({ state: "detached" });
}

async function guidedPass(options, enabled, previousCalls) {
  const { page, traffic, step, ids, full, diagnostics, manual, paired } = options;
  const review = page.getByRole("region", { name: "Attempt review" });
  const optIn = page.getByRole("checkbox", { name: "Review gestures after the test" });
  const advance = page.getByRole("checkbox", { name: "Advance automatically" });
  check(await advance.isChecked(), "demo.accuracy.defaultPacing");
  check(!(await optIn.isChecked()) && !(await review.count()), "demo.review.optIn");
  await start(page, previousCalls);
  const begin = page.getByRole("button", { name: "Begin test", disabled: false });
  await begin.waitFor({ timeout: 60000 });
  const requests = traffic.requests;
  await page.context().setOffline(true);
  if (diagnostics || paired)
    check(
      await page.evaluate(() => {
        const { frameRate, width, height } = window.__camera.tracks.at(-1).getSettings();
        return frameRate === 30 && width === 640 && height === 480;
      }),
      "demo.review.source",
    );
  if (manual || paired) {
    await advance.uncheck();
    check(await optIn.isChecked(), "demo.manual.review");
    if (paired) await page.getByRole("checkbox", { name: "Hide predictions until review" }).check();
    // Pin the first synthetic cue to No, a correct match for Dense and TCN.
    // Only the prompt shuffle during this click uses the deterministic sequence.
    await begin.evaluate((button) => {
      const random = Math.random;
      try {
        Math.random = () => 0;
        button.click();
      } finally {
        Math.random = random;
      }
    });
  } else {
    if (enabled) await optIn.check();
    await begin.click();
  }
  check(!(await review.count()), "demo.review.duringCapture");
  const runPrompts = paired ? pairedPrompts : manual ? manualPrompts : automaticPrompts;
  const { prompts, extras, attempts, selected } = await runPrompts(options, review);
  step("guided test summary and camera release");
  if (full) {
    for (const sign of ["Hello", "No", "Please", "Thank you", "Yes"]) {
      check(prompts.filter((p) => p === sign).length === 10, "demo.accuracy.prompts");
    }
  } else await page.getByRole("button", { name: "End test" }).click();
  if (paired) await finishBlindReview(options, review);
  const report = await verifySummary(page, ids, prompts, full, extras);
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 800 });
  const scores = page.getByRole("region", { name: "Scores", exact: true });
  check(
    await scores.evaluate(
      (el) =>
        el.tabIndex === 0 &&
        el.scrollWidth > el.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
    "demo.accuracy.tableOverflow",
  );
  await page.setViewportSize(desktop);
  await page.waitForFunction((reviewing) => {
    const { active, inference } = window.__probe;
    return (
      window.__camera.tracks.every((t) => t.readyState === "ended") &&
      (reviewing ? active.size === 1 && active.has(inference) : active.size === 0)
    );
  }, enabled);
  check(await page.evaluate(() => !window.__probe.failures), "demo.accuracy.worker");
  let session;
  if (enabled) {
    step("offline gesture review and discard");
    if (manual) session = await verifyDiagnostics(options, review, attempts, report);
    if (paired) await verifyAnalysis(options, review, report);
    await verifyReview(review, ids, report.attempts + report.controls);
    await page.waitForFunction(() => !window.__probe.active.size);
    if (paired)
      check(
        !(await page.getByRole("button", { name: "Download analysis" }).count()),
        "demo.paired.discard",
      );
  } else {
    check(
      !(await review.count()) &&
        !(await page.getByRole("button", { name: /Download (attempt|diagnostics)/ }).count()),
      "demo.review.disabled",
    );
  }
  await page.getByRole("button", { name: "New test" }).click();
  check(
    (await advance.isChecked()) && !(await optIn.isChecked()) && !(await review.count()),
    "demo.review.restart",
  );
  check(requests === traffic.requests, "demo.accuracy.network");
  await page.context().setOffline(false);
  if (manual) await verifyReplay(options, selected, session);
  return report;
}

function summarize(reports) {
  const median = (read) => distribution(reports.map(read)).median;
  return {
    passes: reports.length,
    medianFps: median((r) => r.frames.processedFps),
    dropped: reports.every((r) => r.frames.dropped !== null)
      ? reports.reduce((total, r) => total + r.frames.dropped, 0)
      : null,
    processed: reports.reduce((total, r) => total + r.frames.processed, 0),
    pending: reports.reduce((total, r) => total + r.frames.pending, 0),
    medianFinalizationToDisplayMs: median((r) => r.finalizationToPresentationMs.median),
  };
}

export async function exerciseAccuracy(options) {
  const { page, step, diagnostics, full, manual, paired } = options;
  check([manual, full, paired].filter(Boolean).length <= 1, "demo.accuracy.incompatibleModes");
  step("guided test with synthetic input");
  const nav = page.getByRole("navigation", { name: "Main" });
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await nav.getByRole("button", { name: "Menu" }).click();
  await nav.getByRole("link", { name: "Re-evaluate Saved Attempts" }).waitFor();
  await nav.getByRole("link", { name: "Guided Recognition Test" }).click();
  await page.waitForURL("**/#/accuracy");
  check(
    await page.getByRole("button", { name: "Start camera" }).evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const view = button.closest(".view").getBoundingClientRect();
      return (
        rect.top >= view.top &&
        rect.bottom <= view.bottom &&
        rect.left >= view.left &&
        rect.right <= view.right &&
        document.documentElement.scrollWidth <= window.innerWidth
      );
    }),
    "demo.accuracy.compactCamera",
  );
  await page.setViewportSize(desktop);
  if (!diagnostics || full || manual || paired) {
    const report = await guidedPass(options, diagnostics || manual || paired, 1);
    if (paired)
      console.log("PASS offline paired analysis, blind scoring, miss and aggregate privacy.");
    else if (manual)
      console.log(
        "PASS manual review, offline rescoring, first prediction, extra, miss and downloads.",
      );
    else
      console.log("PASS guided scoring with " + report.attempts + " repeated synthetic sweep(s).");
    return;
  }

  // Alternate pair order. Every pass checks the same sweep, predicted labels and
  // confidence values against the pinned answers, irrespective of the random cue.
  const off = [];
  const on = [];
  for (const enabled of [false, true, true, false, false, true]) {
    step("paired 30 FPS diagnostic pass " + (off.length + on.length + 1));
    const report = await guidedPass(options, enabled, 1 + off.length + on.length);
    (enabled ? on : off).push(report);
  }
  console.log("PASS paired 30 FPS synthetic review", { off: summarize(off), on: summarize(on) });
}
