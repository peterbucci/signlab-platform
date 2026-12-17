import { expected } from "../benchmark/synthetic.mjs";
import { check, downloadJson } from "./checks.mjs";

// Compare actual WASM decisions with both saved clips, including the mirrored extra.
// The second prompt has no detection and must not cause a third classification.
async function verifyResults(page, table, ids, attempts) {
  const replies = await page.evaluate(() => window.__probe.replayed);
  const clips = attempts.flatMap((attempt) => attempt.clips);
  check(replies.length === clips.length, "demo.replay.count");
  for (const [index, reply] of replies.entries()) {
    const decisions = reply.comparisons ?? [{ modelId: reply.bundle.id, decision: reply.decision }];
    check(
      reply.backend === "wasm" &&
        decisions.length === ids.length &&
        ids.every((id) => {
          const saved = clips[index].predictions.find((row) => row.modelId === id);
          const decision = decisions.find((row) => row.modelId === id)?.decision;
          return (
            decision?.kind === "target" &&
            decision.label === saved?.label &&
            Math.abs(decision.confidence - saved.score) <= 1e-5
          );
        }),
      "demo.replay.parity",
    );
  }
  const headers = await table.getByRole("columnheader").allInnerTexts();
  const rows = table.locator("tbody tr");
  check((await rows.count()) === ids.length, "demo.replay.models");
  for (const id of ids) {
    const row = rows.filter({ hasText: expected[id].name });
    const values = await row.locator("th, td").allInnerTexts();
    const cell = (name) => values[headers.indexOf(name)];
    const correct = attempts[0].outcomes.find((o) => o.modelId === id).outcome === "correct";
    check(
      cell("Correct") === (correct ? "1" : "0") &&
        cell("Wrong") === (correct ? "0" : "1") &&
        cell("Missed") === String(attempts.length - 1) &&
        cell("Extra") === "1" &&
        cell("Reproduced") === "2 / 2",
      "demo.replay.scoring",
    );
  }
}

async function verifyBenchmark(page) {
  await page.getByRole("button", { name: "Download benchmark" }).waitFor();
  const report = await downloadJson(page, "Download benchmark", "signlab-boundaries.json");
  const { parity, results, captureHashesVerified, decision } = report;
  const table = page.getByRole("table", { name: "Gesture boundary comparisons" });
  const pauseRow = table.getByRole("row").filter({ hasText: "Allow 3 more pause frames" });
  const { baselineWaitMs, simulatedWaitMs } = results.find(
    ({ recipe }) => recipe.id === "bridge-pause",
  ).metrics;
  check(
    (await pauseRow.getByRole("cell").last().innerText()) ===
      baselineWaitMs.p95.toFixed(0) + " → " + simulatedWaitMs.p95.toFixed(0),
    "demo.replay.matchedDelay",
  );
  check(
    captureHashesVerified &&
      parity.passed &&
      parity.checkedClips === 2 &&
      parity.checkedPredictions === 6 &&
      parity.eligible === 2 &&
      results.length === 8 &&
      results[0].metrics.models.every(({ overall }) => {
        const { extra, missed } = overall.baseline;
        return extra === 1 && missed === 1;
      }) &&
      decision.selected === "live" &&
      !/xyz|inputSeq|timeUs|attempts"|predictions"|synthetic\.json/.test(JSON.stringify(report)),
    "demo.replay.benchmark",
  );
}

export async function verifyReplay({ page, ids, traffic, step }, selected, session) {
  const calls = await page.evaluate(() => window.__camera.calls);
  const input = page.getByLabel("Diagnostic JSON").and(page.locator("input:enabled"));
  const table = page.getByRole("table", { name: "Replay by model" });
  const cases = [{ file: selected }, { file: session }];
  if (ids.length === 3) cases.push({ file: session, benchmark: true });
  for (const { file, benchmark } of cases) {
    step("prepare local classifiers for replay");
    if (file === selected) {
      const nav = page.getByRole("navigation", { name: "Main" });
      await nav.getByRole("button", { name: "Evaluation" }).click();
      await nav.getByRole("link", { name: "Re-evaluate Saved Attempts" }).click();
      await page.waitForURL("**/#/replay");
    } else await page.getByRole("button", { name: "Prepare models" }).click();
    await input.waitFor({ state: "attached", timeout: 60000 });
    if (file === selected) {
      step("wrong-file recovery without losing the prepared models");
      for (const [format, path] of [
        ["signlab-guided-accuracy/1", "accuracy"],
        ["signlab-session-review/1", "sessions"],
      ]) {
        await input.setInputFiles({
          name: "synthetic.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify({ format })),
        });
        await page
          .getByRole("alert")
          .locator('a[href="#/' + path + '"]')
          .waitFor();
      }
    }
    await page.evaluate(() => {
      const probe = window.__probe;
      probe.replayed = [];
      probe.inference.addEventListener("message", ({ data }) => {
        if (data.type === "result") probe.replayed.push(data);
      });
    });

    if (benchmark) {
      step("offline boundary sweep and aggregate download");
      await page.getByRole("checkbox", { name: "Benchmark gesture boundaries" }).check();
    } else {
      step(
        file === selected ? "offline selected attempt replay" : "offline diagnostic session replay",
      );
    }
    const requests = traffic.requests;
    await page.context().setOffline(true);
    await input.setInputFiles({
      name: "synthetic.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });
    if (benchmark) await verifyBenchmark(page);
    else {
      await table.waitFor();
      await verifyResults(page, table, ids, file.attempts);
    }
    if (file === session) {
      const viewport = page.viewportSize();
      for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 812 });
        check(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          "demo.replay.mobileOverflow",
        );
      }
      const region = page.getByRole("region", {
        name: benchmark ? "Detector comparisons" : "Replay by model",
      });
      await region.press("ArrowRight");
      await page.waitForFunction(() => document.activeElement.scrollLeft > 0);
      check(
        await region.evaluate((area) => {
          area.scrollLeft = area.scrollWidth;
          const first = area.querySelector("tbody th").getBoundingClientRect();
          const last = area.querySelector("thead th:last-child").getBoundingClientRect();
          return (
            area.tabIndex === 0 &&
            area.matches(":focus-visible") &&
            first.right <= last.left &&
            last.right <= area.getBoundingClientRect().right + 1 &&
            window.scrollX === 0
          );
        }),
        "demo.replay.mobileTable",
      );
      await page.setViewportSize(viewport);
    }
    await page.getByRole("button", { name: "Discard replay" }).click();
    await page.getByRole("button", { name: "Prepare models" }).waitFor();
    await page.waitForFunction(() => window.__probe.active.size === 0);
    check(
      await page.evaluate(
        (before) => window.__camera.calls === before && !window.__probe.failures,
        calls,
      ),
      "demo.replay.isolation",
    );
    check(traffic.requests === requests && !traffic.forbidden, "demo.replay.network");
    await page.context().setOffline(false);
  }
  if (ids.length === 3) console.log("PASS offline boundary benchmark and aggregate download.");
  console.log("PASS offline replay of both synthetic downloads, score parity and discard.");
}
