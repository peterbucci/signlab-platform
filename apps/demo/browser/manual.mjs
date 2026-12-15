import { expected, sweep } from "../benchmark/synthetic.mjs";
import { check, downloadJson } from "./checks.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const cueLabel = (prompt) => prompt.toLowerCase().replaceAll(" ", "_");

async function selectedAttempt(page, number, prompt) {
  const file = await downloadJson(page, "Download attempt", "signlab-attempt-" + number + ".json");
  const [attempt] = file.attempts;
  check(
    file.format === "signlab-guided-diagnostics/1" &&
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

export async function manualPrompts({ page, ids, step }, review) {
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
  const labels = await page
    .getByRole("tabpanel", { name: "Last prediction" })
    .locator(".comparison b")
    .allInnerTexts();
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
  await review.getByRole("img", { name: "Mirrored hand with 21 tracked points" }).waitFor();
  const revisited = await selectedAttempt(page, 1, first);
  check(JSON.stringify(selected) === JSON.stringify(revisited), "demo.manual.changed");
  await button(page, "Next attempt").click();
  check((await selector.inputValue()) === "1", "demo.manual.forward");
  await page.setViewportSize(viewport);
  return { prompts: [first, null], extras: 1, attempts: [signed, missed], selected };
}

export async function verifyDiagnostics(page, attempts) {
  const file = await downloadJson(page, "Download diagnostics", "signlab-diagnostics.json");
  check(
    file.format === "signlab-guided-diagnostics/1" &&
      JSON.stringify(file.attempts) === JSON.stringify(attempts),
    "demo.manual.allAttempts",
  );
  return file;
}
