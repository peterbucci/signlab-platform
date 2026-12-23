// Only for the isolated PostgreSQL check stack. Never log the pairing code or cookies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const [root, executablePath] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: executablePath || undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 880 } });
let checks = 0,
  streams = 0;
const code = readFileSync(0, "utf8").trim();
const origin = root + "/#jobs";
context.on("request", (req) => {
  if (req.url().endsWith("/monitor/check")) checks++;
  if (req.url().includes("stream=true")) streams++;
});
const page = await context.newPage();
page.setDefaultTimeout(14000);
const button = (name) => page.getByRole("button", { name, exact: true });
const live = () => page.locator(".job-link").filter({ hasText: "Live" }).waitFor();
const progress = page.getByRole("progressbar");
let job;
async function snapshot(label) {
  const reply = await context.request.get(root + "/monitor/jobs/" + job + "/events", {
    headers: { "Sec-Fetch-Site": "same-origin" },
  });
  assert.equal(reply.status(), 200);
  const data = await reply.json();
  assert.equal(data.job.job_id, job);
  assert.ok(data.events.length <= 23);
  assert.ok(!JSON.stringify(data).includes("token"));
  console.log("MONITOR_TRACE " + JSON.stringify({ label, data }));
  return data;
}
try {
  await page.goto(origin);
  await page.getByLabel("Pairing code").fill(code);
  await button("Connect Studio").click();
  await button("Run synthetic check").waitFor();
  await page.locator(".job-detail").waitFor();
  await page.waitForFunction(async () => !!(await caches.match("/")));
  const before = page.url();
  job = before.split("/").at(-1);
  const recovered = await snapshot("Recovered");
  assert.equal(recovered.job.attempts, 2);
  assert.equal(recovered.job.status, "succeeded");
  await page.getByText("Attempt 2", { exact: true }).waitFor();
  assert.equal(await page.locator(".job-attempt").count(), 2);
  await button("Run synthetic check").click();
  await page.waitForURL((url) => url.href !== before && url.hash.startsWith("#jobs/"));
  job = page.url().split("/").at(-1);
  const url = page.url();
  await progress.waitFor();
  await live();
  const initial = await snapshot("Running");
  assert.equal(initial.job.status, "running");
  await page.reload();
  await progress.waitFor();
  await live();
  assert.equal(page.url(), url);
  await context.setOffline(true);
  await page.getByText("Disconnected", { exact: true }).waitFor();
  const offlineCursor = Number(await page.locator(".job-detail").getAttribute("data-cursor"));
  console.log("MONITOR_OFFLINE " + offlineCursor);
  assert.ok(offlineCursor >= initial.job.event_seq - 1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Waiting for the private stack").waitFor();
  await context.setOffline(false);
  await progress.waitFor();
  await live();
  assert.equal(page.url(), url);
  const restored = await snapshot("Reconnected");
  assert.ok(restored.job.event_seq > offlineCursor);
  console.log("RESTART");
  await page.waitForFunction(
    (n) => Number(document.querySelector(".job-detail")?.dataset.cursor) > n + 3,
    restored.job.event_seq,
  );
  assert.equal((await snapshot("API restored")).job.status, "running");
  // Drop only the event stream. Keep ordinary authenticated reads working.
  await page.route("**/*stream=true", (route) => route.abort());
  await page.reload();
  await page.getByText("Polling", { exact: true }).waitFor();
  const polling = await snapshot("Polling");
  await page.waitForFunction(
    (n) => Number(document.querySelector(".job-detail")?.dataset.cursor) > n,
    polling.job.event_seq,
  );
  await page.close();
  assert.equal(context.pages().length, 0);
  // Wait via the test observer, with no Studio tab open.
  for (let n = 0; n < 75; n++) {
    const r = await context.request.get(root + "/monitor/jobs/" + job + "/events", {
      headers: { "Sec-Fetch-Site": "same-origin" },
    });
    if (r.ok() && (await r.json()).job.status === "succeeded") break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const later = await context.newPage();
  await later.goto(origin);
  await later.getByText("Output verified", { exact: true }).waitFor();
  assert.equal(later.url(), url);
  const final = await snapshot("Completed while closed");
  assert.equal(final.job.status, "succeeded");
  assert.ok(final.job.output_id && final.job.attempts === 1);
  assert.equal(checks, 1);
  assert.ok(streams >= 3);
  await later.getByRole("button", { name: "All events" }).click();
  assert.equal(await later.locator(".job-log li").count(), final.events.length);
  await later.getByText("Lineage & identifiers").click();
  await later.getByText(final.job.output_id, { exact: true }).waitFor();
  for (const width of [1280, 390, 320]) {
    await later.setViewportSize({ width, height: 850 });
    assert.ok(await later.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await later.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  const violations = await later.evaluate(async () =>
    (await window.axe.run()).violations.map((x) => x.id),
  );
  assert.deepEqual(violations, []);
  await later.getByRole("button", { name: "Run synthetic check" }).click();
  await later.locator(".job-state.running").waitFor();
  await later.getByRole("button", { name: "Cancel job" }).click();
  await later.getByRole("button", { name: "Confirm cancellation" }).click();
  await later.locator(".job-state.cancelled").waitFor();
  job = later.url().split("/").at(-1);
  const cancelled = await snapshot("Cancelled");
  assert.equal(cancelled.job.status, "cancelled");
  assert.equal(cancelled.job.output_id, null);
  assert.equal(checks, 2);
  console.log(
    "Browser passed. Live SSE, online and offline reload, connection loss, API restart, polling, completion while closed, cancellation, narrow layouts and accessibility. One submission per deliberate click.",
  );
} finally {
  await browser.close();
}
