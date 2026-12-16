import { expected, sweep } from "../benchmark/synthetic.mjs";
import { check, downloadJson } from "./checks.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const cueLabel = (prompt) => prompt.toLowerCase().replaceAll(" ", "_");

async function selectedAttempt(page, number, prompt) {
  const file = await downloadJson(page, "Download attempt", "signlab-attempt-" + number + ".json");
  const [attempt] = file.attempts;
  check(
    file.format === "signlab-guided-diagnostics/2" &&
      file.attempts.length === 1 &&
      attempt.number === number &&
      attempt.cue === cueLabel(prompt) &&
      attempt.frames.length > 0 &&
      !attempt.truncated,
    "demo.manual.selection",
  );
  return file;
}

// Wait longer than a preparation timer, using the live preview as the clock.
// A movement made during review must never even reach the detector.
async function verifyPause(page) {
  // Chromium may stop painting a video below the fold while inspecting the chart.
  await page.getByLabel("Camera preview").scrollIntoViewIfNeeded();
  const paused = await page.evaluate((hands) => {
    window.__probe.sweep = hands;
    return { frames: window.__probe.frames, time: document.querySelector("video").currentTime };
  }, sweep);
  await page.waitForFunction(
    (time) => document.querySelector("video").currentTime > time + 2.2,
    paused.time,
  );
  check(
    await page.evaluate((frames) => {
      window.__probe.sweep = [];
      return window.__probe.frames === frames && window.__probe.active.size === 2;
    }, paused.frames),
    "demo.manual.processing",
  );
  check(await button(page, "Continue").isVisible(), "demo.manual.advanced");
}

function verifyClips(attempt, ids) {
  const { clips, outcomes, frames } = attempt;
  check(
    clips.length === 2 &&
      clips.every(
        (clip) =>
          clip.inPrompt &&
          clip.status === "presented" &&
          clip.inputComplete &&
          clip.inputSeq.length === 10 &&
          clip.inputSeq.every(
            (seq) => frames.find((frame) => frame.seq === seq)?.xyz?.length === 63,
          ),
      ),
    "demo.manual.inputs",
  );
  check(
    ids.every((id) => {
      const row = outcomes.find((o) => o.modelId === id);
      const label = cueLabel(expected[id].label);
      return (
        row?.label === label &&
        Math.abs(row.score - expected[id].score) < 1e-5 &&
        row.outcome === (label === attempt.cue ? "correct" : "wrong") &&
        row.extra === 1
      );
    }),
    "demo.manual.firstScore",
  );
}

const comparison = (review) => review.getByRole("region", { name: "Clip comparison" });

async function editMarkers(review) {
  const slider = review.getByRole("slider", { name: "Review frame" });
  const score = button(review, "Rescore selection");
  check(await score.isEnabled(), "demo.boundaries.initial");
  // The automatic sweep has exactly ten samples. Moving either marker inward
  // must prevent submission until the original range is restored.
  await slider.press("ArrowRight");
  await slider.press("i");
  const status = review.getByRole("region", { name: "Gesture boundaries" }).getByRole("status");
  check(
    (await score.isDisabled()) && /10 tracked frames.*9/.test(await status.innerText()),
    "demo.boundaries.start",
  );
  await slider.press("ArrowLeft");
  await button(review, "Set start").click();
  check(await score.isEnabled(), "demo.boundaries.restore");
  await slider.press("o");
  check(await score.isDisabled(), "demo.boundaries.end");
  await button(review, "Reset range").click();
  check(await score.isEnabled(), "demo.boundaries.reset");
}

async function rescore({ page, ids, traffic }, review, attempt) {
  const requests = traffic.requests;
  const previous = await page.evaluate(() => window.__probe.result.requestId);
  const pair = comparison(review);
  check(!(await pair.count()), "demo.boundaries.stale");
  await button(review, "Rescore selection").click();
  await pair.waitFor();
  const result = await page.evaluate(() => window.__probe.result);
  check(result.requestId !== previous && result.backend === "wasm", "demo.boundaries.worker");
  const decisions = result.comparisons ?? [
    { modelId: result.bundle.id, decision: result.decision },
  ];
  const [clip] = attempt.clips;
  const range = "Frames " + clip.first + "–" + clip.last;
  check(
    (await pair.getByText(range, { exact: true }).count()) === 2 &&
      (await pair.getByRole("img").count()) === 2,
    "demo.boundaries.clips",
  );
  for (const id of ids) {
    const { name, label, score } = expected[id];
    const decision = decisions.find((row) => row.modelId === id)?.decision;
    const original = clip.predictions.find((row) => row.modelId === id);
    const cells = await pair
      .getByRole("row")
      .filter({ hasText: name })
      .getByRole("cell")
      .allInnerTexts();
    const outcome = cueLabel(label) === attempt.cue ? "Match" : "Wrong";
    check(
      decision?.kind === "target" &&
        decision.label === cueLabel(label) &&
        decision.label === original?.label &&
        decision.confidence === original.score &&
        Math.abs(decision.confidence - score) < 1e-5 &&
        cells.length === 2 &&
        cells.every(
          (text) =>
            text.includes(label) &&
            text.includes((score * 100).toFixed(1) + "%") &&
            text.includes(outcome),
        ),
      "demo.boundaries.parity",
    );
  }
  check(requests === traffic.requests && !traffic.forbidden, "demo.boundaries.network");
}

async function extendStart(page, review, attempt) {
  // The synthetic sweep includes tracked motion just before the automatic start.
  const slider = review.getByRole("slider", { name: "Review frame" });
  await slider.press("ArrowLeft");
  await slider.press("i");
  const start = attempt.frames[Number(await slider.inputValue())].seq;
  const [clip] = attempt.clips;
  const pair = comparison(review);
  const previous = await page.evaluate(() => window.__probe.result.requestId);
  await button(review, "Rescore selection").click();
  await pair.getByText("Before start", { exact: true }).waitFor();
  const result = await page.evaluate(() => window.__probe.result);
  const predictions = result.comparisons ?? [result];
  const ranges = await pair.locator("figcaption span").allTextContents();
  check(
    result.requestId !== previous &&
      ranges[0] === `Frames ${clip.first}–${clip.last}` &&
      ranges[1] === `Frames ${start}–${clip.last}` &&
      predictions.some(({ decision }, i) => decision.confidence !== clip.predictions[i].score),
    "demo.boundaries.extend",
  );
}

export async function manualPrompts(options, review) {
  const { page, ids, step } = options;
  const current = page.getByRole("tab", { name: "Current sign" });
  const latest = page.getByRole("tab", { name: "Last prediction" });
  const rows = page.getByRole("tabpanel", { name: "Current sign" }).locator(".comparison > div");
  const signNow = page.getByTestId("cue").filter({ hasText: "Sign now" });
  const advance = page.getByRole("checkbox", { name: "Advance automatically" });
  const next = button(page, "Continue");
  const selector = review.getByRole("combobox", { name: "Attempt", exact: true });

  step("switch to automatic pacing during the first sign");
  check(!(await advance.isChecked()), "demo.manual.initialPacing");
  check((await latest.getAttribute("aria-selected")) === "true", "demo.manual.defaultTab");
  await current.click();
  await signNow.waitFor();
  const first = await page.getByTestId("prompt").innerText();
  check(first === "No", "demo.boundaries.cue");
  await advance.check();
  // Mirror the second sweep so the latest response can differ from the scored one.
  const mirrored = structuredClone(sweep);
  for (const [hand] of mirrored) {
    for (const point of hand.imageLandmarks) point.x = 1 - point.x;
  }
  await page.evaluate(
    (hands) => {
      window.__probe.sweep = hands;
    },
    [...sweep, ...mirrored],
  );
  const firstLabel = rows.first().getByText(expected[ids[0]].label, { exact: true });
  await firstLabel.waitFor();
  step("switch back to manual pacing without replacing the first score");
  await advance.uncheck();
  check(
    (await signNow.isVisible()) &&
      (await page.getByTestId("prompt").innerText()) === first &&
      (await firstLabel.isVisible()),
    "demo.manual.preserved",
  );
  await next.waitFor();
  await review.waitFor();
  for (const id of ids) {
    const { name, label } = expected[id];
    const row = rows.filter({ hasText: name });
    check(
      (await row.locator("b").innerText()) === label &&
        (await row.innerText()).includes(label === first ? "Match" : "Wrong"),
      "demo.manual.current",
    );
  }
  await latest.click();
  const result = await page.evaluate(() => window.__probe.result);
  const lastLabels = page
    .getByRole("tabpanel", { name: "Last prediction" })
    .locator(".comparison b");
  const labels = await lastLabels.allInnerTexts();
  check(
    result.requestId === 1 &&
      ids.every((id, i) => {
        const decision =
          result.comparisons?.find((row) => row.modelId === id)?.decision ?? result.decision;
        return cueLabel(labels[i]) === decision.label;
      }),
    "demo.manual.latest",
  );

  step("offline review while the preview remains live");
  await current.click();
  check(!(await button(page, "Download diagnostics").count()), "demo.manual.earlyExport");
  const selected = await selectedAttempt(page, 1, first);
  const [signed] = selected.attempts;
  verifyClips(signed, ids);
  step("edit boundaries and rescore the original sweep offline while paused");
  await editMarkers(review);
  await rescore(options, review, signed);
  await extendStart(page, review, signed);
  await latest.click();
  const after = await lastLabels.allInnerTexts();
  check(after.join() === labels.join(), "demo.boundaries.livePrediction");
  await current.click();
  await verifyPause(page);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "demo.manual.mobileOverflow",
  );

  step("resume automatically from review without a separate Continue click");
  await advance.check();
  await page.getByTestId("cue").filter({ hasText: "Get ready" }).waitFor();
  check((await advance.isChecked()) && !(await review.count()), "demo.manual.between");
  step("request a manual pause during preparation for an empty prompt");
  await advance.uncheck();
  await signNow.waitFor();
  const second = await page.getByTestId("prompt").innerText();
  check((await rows.filter({ hasText: "Waiting" }).count()) === ids.length, "demo.manual.reset");
  await next.waitFor();
  check((await rows.filter({ hasText: "Missed" }).count()) === ids.length, "demo.manual.missing");
  check((await selector.inputValue()) === "1", "demo.manual.latestAttempt");
  check(
    !(await comparison(review).count()) && (await button(review, "Rescore selection").isDisabled()),
    "demo.boundaries.empty",
  );
  const [missed] = (await selectedAttempt(page, 2, second)).attempts;
  check(
    missed.frames[0].seq > signed.frames.at(-1).seq &&
      missed.frames.some((frame) => frame.seq >= missed.first && frame.seq <= missed.last) &&
      !missed.clips.length &&
      missed.outcomes.every((row) => row.outcome === "missed"),
    "demo.manual.separate",
  );

  step("revisit completed attempts without rescoring");
  await button(page, "Previous attempt").click();
  await review
    .locator(".review-inspector")
    .getByRole("img", { name: "Mirrored hand with 21 tracked points" })
    .waitFor();
  await comparison(review).waitFor();
  const revisited = await selectedAttempt(page, 1, first);
  check(JSON.stringify(selected) === JSON.stringify(revisited), "demo.manual.changed");
  await button(page, "Next attempt").click();
  check((await selector.inputValue()) === "1", "demo.manual.forward");
  await page.setViewportSize(viewport);
  step("continue without carrying a review into the next prompt");
  await next.click();
  await page.getByTestId("cue").filter({ hasText: "Get ready" }).waitFor();
  check(
    !(await review.count()) && (await rows.filter({ hasText: "Waiting" }).count()) === ids.length,
    "demo.boundaries.continue",
  );
  return { prompts: [first, null], extras: 1, attempts: [signed, missed], selected };
}

export async function verifyDiagnostics(options, review, attempts, report) {
  const { page, step } = options;
  step("discard and rescore offline with the camera off");
  await comparison(review).waitFor();
  await button(review, "Discard review").click();
  await comparison(review).waitFor({ state: "detached" });
  await rescore(options, review, attempts[0]);
  const unchanged = await downloadJson(page, "Download summary", "signlab-accuracy.json");
  check(JSON.stringify(unchanged) === JSON.stringify(report), "demo.boundaries.summary");
  const file = await downloadJson(page, "Download diagnostics", "signlab-diagnostics.json");
  check(
    file.format === "signlab-guided-diagnostics/2" &&
      JSON.stringify(file.attempts) === JSON.stringify(attempts),
    "demo.manual.allAttempts",
  );
  return file;
}
