// Drive the real, verified browser worker. No separate inference implementation
// and no test hook in the release bundle. Only the aggregate download leaves it.
import { lstat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { check, createCheckedContext, downloadJson } from "../browser/checks.mjs";
import { startLocal } from "../scripts/local.mjs";

let server;
let browser;
let stage = "arguments";
try {
  const { values } = parseArgs({
    options: {
      development: { type: "string" },
      "task-root": { type: "string" },
      "comparison-root": { type: "string" },
    },
  });
  if (!values.development) throw new Error();
  stage = "diagnostic file (up to 64 MiB)";
  const info = await lstat(values.development);
  if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error();
  stage = "verified local assets";
  server = await startLocal({
    taskRoot: values["task-root"] ?? process.env.SIGNLAB_TASK_ROOT ?? "../../artifacts/mediapipe",
    comparisonRoot: values["comparison-root"],
  });
  check(server.comparisons.length === 3, "demo.boundaries.assets");
  stage = "Chromium startup";
  browser = await chromium.launch();
  const { context, traffic } = await createCheckedContext(browser, server, true);
  const page = await context.newPage();
  page.on("pageerror", () => traffic.errors++);
  stage = "model preparation";
  await page.goto(server.origin + "/#/replay");
  const input = page.getByLabel("Diagnostic JSON", { exact: true });
  await page.getByRole("checkbox", { name: "Benchmark gesture boundaries" }).check();
  await page.locator("input[type=file]:enabled").waitFor();
  await context.setOffline(true);
  const requests = traffic.requests;
  stage = "diagnostic validation and replay";
  await input.setInputFiles(values.development);
  const download = page.getByRole("button", { name: "Download benchmark", exact: true });
  await download.or(page.getByRole("alert")).first().waitFor({ timeout: 180000 });
  check(await download.isVisible(), "demo.boundaries.failed");
  const report = await downloadJson(page, "Download benchmark", "signlab-boundaries.json");
  await page.getByRole("button", { name: "Discard replay" }).click();
  stage = "offline and privacy checks";
  check(
    traffic.requests === requests &&
      !traffic.forbidden &&
      !traffic.errors &&
      (await page.evaluate(() => window.__camera.calls === 0)),
    "demo.boundaries.offline",
  );
  check(report.format === "signlab-boundary-benchmark/1", "demo.boundaries.report");
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (!report.parity.passed) process.exitCode = 2;
} catch {
  // Native file and Playwright errors can include local paths or input contents.
  console.error(
    "Boundary benchmark failed during " +
      stage +
      ". Use --development=<private diagnostics JSON> with all three desktop models.",
  );
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
}
