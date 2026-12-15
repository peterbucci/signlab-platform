import { sweep } from "../benchmark/synthetic.mjs";
import { check, downloadJson } from "./checks.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const analysis = (page) => page.getByRole("region", { name: "Recognition analysis" });
const download = (page) => downloadJson(page, "Download analysis", "signlab-analysis.json");

export async function pairedPrompts({ page, step }, review) {
  const signNow = page.getByTestId("cue").filter({ hasText: "Sign now" });
  const next = button(page, "Continue");
  async function sign(hands) {
    await signNow.waitFor();
    const prompt = await page.getByTestId("prompt").innerText();
    await page.evaluate((input) => {
      window.__probe.sweep = input;
    }, hands);
    await next.waitFor();
    await button(review, "Save and compare").waitFor();
    check(
      !(await page.getByRole("tab").count()) &&
        !(await review.getByRole("region", { name: "Clip comparison" }).count()) &&
        !(await button(page, "Download attempt").count()),
      "demo.paired.blind",
    );
    return prompt;
  }
  step("save a first blind selection while paused");
  const first = await sign(sweep);
  const slider = review.getByRole("slider", { name: "Review frame" });
  await slider.press("ArrowRight");
  await slider.press("i");
  await button(review, "Save and compare").click();
  await review.getByRole("heading", { name: "First blind review" }).waitFor();
  await next.click();
  step("retain a tracked hand without triggering a second live detection");
  await sign(Array(18).fill(sweep[0]));
  return { prompts: [first, null] };
}

export async function finishBlindReview({ page, step }, review) {
  step("finish the missed gesture after the camera stops");
  await button(page, "Reveal all results").waitFor();
  check(
    !(await analysis(page).count()) &&
      !(await page.getByRole("button", { name: /^Download/ }).count()),
    "demo.paired.premature",
  );
  await button(review, "Next attempt").click();
  await button(review, "Save and compare").click();
  await review.getByText("No automatic clip").waitFor();
  await analysis(page).waitFor();
}

export async function verifyAnalysis({ page, ids, step }, review, summary) {
  step("keep first blind results separate from later edits");
  const before = await download(page);
  await button(review, "Previous attempt").click();
  await button(review, "Reset range").click();
  await button(review, "Rescore selection").click();
  await review.getByRole("heading", { name: "Exploratory edit" }).waitFor();
  const after = await download(page);
  check(
    after.format === "signlab-paired-analysis/1" &&
      after.models.length === ids.length &&
      ids.every((id) => {
        const live = summary.models.find((m) => m.modelId === id);
        const first = before.models.find((m) => m.modelId === id).overall;
        const row = after.models.find((m) => m.modelId === id).overall;
        return (
          first.exploratory === 0 &&
          row.exploratory === 1 &&
          row.attempts === 2 &&
          row.pairs === 2 &&
          row.excluded === 0 &&
          row.missed === 1 &&
          row.pairedMisses === 1 &&
          row.automaticCorrect === live.correct &&
          row.reviewedCorrect === first.reviewedCorrect &&
          row.improved + row.worsened + row.unchanged === 2
        );
      }),
    "demo.paired.counts",
  );
  const privateKey =
    /"(attemptId|number|cue|clips|bounds|xyz|seq|timeUs|inputSeq|landmarks|markers|predictions|issues|filename|path)"\s*:/i;
  check(!privateKey.test(JSON.stringify(after)), "demo.paired.privacy");
  const original = await downloadJson(page, "Download summary", "signlab-accuracy.json");
  check(JSON.stringify(original) === JSON.stringify(summary), "demo.paired.original");
}
