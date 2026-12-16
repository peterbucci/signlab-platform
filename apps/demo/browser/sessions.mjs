// The app uses a synthetic camera and the test context's sandboxed disk. No camera
// permission, real directory picker, installed models or personal recordings.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { startLocal } from "../scripts/local.mjs";
import { check, run, start } from "./checks.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const utc = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const retentionEnd = utc(30).slice(0, 10);

async function layout(page) {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    check(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "demo.sessions.overflow",
    );
  }
}

async function approve(page) {
  await field(page, "Signer ID").fill("synthetic-signer");
  await field(page, "Approval ID").fill("synthetic-grant");
  await field(page, "Retention ends (UTC)").fill(retentionEnd);
  await page.getByRole("checkbox", { name: /I have verified/ }).check();
}

async function download(page, name, suffix) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
  check(file.suggestedFilename().endsWith(suffix), "demo.sessions.name");
  return file;
}

// Keep the real writer, file reader, and timing sidecar in this context's
// private filesystem. Only the native folder selection is simulated.
function mockFolder() {
  window.__folderOpened = false;
  window.showDirectoryPicker = () => {
    window.__folderOpened = true;
    return navigator.storage.getDirectory();
  };
}

async function annotate(page, label, scenario) {
  await page.getByRole("combobox", { name: "Label", exact: true }).selectOption(label);
  if (scenario) await page.getByRole("checkbox", { name: scenario }).check();
  await page.getByRole("combobox", { name: "Review status" }).selectOption("reviewed");
  await button(page, "Add interval").click();
}

async function capture(page, step) {
  step("explicit silent preview");
  await layout(page);
  check(await button(page, "Start camera").isDisabled(), "demo.sessions.permission");
  await approve(page);
  await start(page);
  check(await page.evaluate(() => !window.__folderOpened), "demo.sessions.preview");

  step("write a synthetic session, stop and release the camera");
  await button(page, "Record session").click();
  await page.getByText(/^\d{2,} frames/).waitFor();
  await button(page, "Stop recording").click();
  await button(page, "Set start").waitFor();
  check(
    await page.evaluate(() => window.__camera.tracks.every((t) => t.readyState === "ended")),
    "demo.sessions.release",
  );
  await layout(page);

  step("review captured frames and download the draft");
  await button(page, "Set start").click();
  await button(page, "Next frame").click();
  await button(page, "Set end").click();
  await annotate(page, "hello");
  const file = await download(page, "Download review", ".review.private.json");
  const draft = JSON.parse(await readFile(await file.path(), "utf8"));
  const stored = await page.evaluate(async (source) => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle(source + ".y4m");
    const bytes = await (await handle.getFile()).arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const timing = await dir.getFileHandle(source + ".review.private.json");
    return {
      hash: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join(""),
      original: JSON.parse(await (await timing.getFile()).text()),
    };
  }, draft.source);
  check(
    draft.format === "signlab-session-review/1" &&
      draft.sha256 === stored.hash &&
      draft.sha256 === stored.original.sha256 &&
      draft.intervals.length === 1 &&
      draft.intervals[0].label === "hello" &&
      draft.intervals[0].first === 0 &&
      draft.intervals[0].last === 1 &&
      draft.timestampsUs.length >= 10 &&
      draft.timestampsUs.length === draft.frames &&
      draft.timestampsUs.every((t, i) => t === stored.original.timestampsUs[i]),
    "demo.sessions.draft",
  );
}

// Eleven synthetic frames, distributed over 366,667 microseconds. Exercise a
// non-zero source origin and contiguous labels with exclusive end timestamps.
async function reviewExternal(page, step, directory) {
  step("review a native 30 FPS file without camera access");
  const chunks = [Buffer.from("YUV4MPEG2 W640 H480 F30:1 Ip C420jpeg\n")];
  for (let i = 0; i < 11; i++) {
    const pixels = Buffer.alloc(460800, 128);
    pixels.fill(20 + 18 * i, 0, 640 * 480);
    chunks.push(Buffer.from("FRAME\n"), pixels);
  }
  const bytes = Buffer.concat(chunks);
  const video = join(directory, "synthetic.y4m");
  await writeFile(video, bytes);
  await button(page, "Open recording").click();
  check(await field(page, "Session files").isDisabled(), "demo.sessions.importPermission");
  await approve(page);
  await page.getByText(/Opening an external Y4M/).click();
  await field(page, "Recorded at (UTC)").fill(utc(-1).slice(0, 16));
  await field(page, "Source start (µs)").fill("750000");
  await field(page, "Session files").setInputFiles(video);
  const brightness = () =>
    page
      .getByRole("img", { name: "Original video frame" })
      .evaluate((canvas) => canvas.getContext("2d").getImageData(0, 0, 1, 1).data[0]);
  await button(page, "Next frame").click();
  await button(page, "Set start").click();
  check((await brightness()) < 50, "demo.sessions.firstFrame");
  for (let i = 0; i < 3; i++) await button(page, "Next frame").click();
  await button(page, "Set end").click();
  await annotate(page, "hello", "Fast");
  await button(page, "Set start").click();
  await page.getByRole("slider", { name: "Session frame" }).press("End");
  await button(page, "Set end").click();
  check((await brightness()) > 185, "demo.sessions.lastFrame");
  await annotate(page, "inactive", "Idle");

  step("protect unsaved edits when leaving Sessions");
  const dismissed = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await page.getByRole("link", { name: "Live Recognition", exact: true }).click();
  await dismissed;
  check(page.url().endsWith("/#/sessions"), "demo.sessions.unsaved");

  step("reopen both files and require fresh approval");
  const confirm = page.getByRole("checkbox", { name: /I checked the video/ });
  await confirm.check();
  const review = await download(page, "Download review", ".review.private.json");
  const reviewPath = join(directory, review.suggestedFilename());
  await review.saveAs(reviewPath);
  await button(page, "Close session").click();
  await button(page, "Open recording").click();
  await approve(page);
  await field(page, "Session files").setInputFiles([video, reviewPath]);
  await confirm.waitFor();
  check(!(await confirm.isChecked()), "demo.sessions.confirmation");
  check(await button(page, "Export manifest").isDisabled(), "demo.sessions.unreviewed");
  await layout(page);

  step("export reviewed boundaries and check the manifest with Python");
  await confirm.check();
  const file = await download(page, "Export manifest", ".sessions.private.json");
  const path = join(directory, "synthetic.sessions.private.json");
  await file.saveAs(path);
  const { sessions } = JSON.parse(await readFile(path, "utf8"));
  const [session] = sessions;
  const [target, negative] = session.intervals;
  check(
    sessions.length === 1 &&
      session.sha256 === createHash("sha256").update(bytes).digest("hex") &&
      session.intervals.length === 2 &&
      target.startUs === 783333 &&
      target.endUs === 916667 &&
      negative.startUs === target.endUs &&
      negative.endUs === 1116667,
    "demo.sessions.boundaries",
  );
  const checker = fileURLToPath(new URL("../../../tools/check_sessions.py", import.meta.url));
  const python = process.platform === "win32" ? "python" : "python3";
  const audit = spawnSync(python, ["-B", checker, path], { encoding: "utf8", windowsHide: true });
  check(!audit.error, "demo.sessions.python");
  check(audit.status === 1, "demo.sessions.audit");
  const { development, evaluation } = JSON.parse(audit.stdout);
  check(
    evaluation === null &&
      development.sourceFrameRate === 30 &&
      development.byPrompt.hello === 1 &&
      development.negativeUs === 200000 &&
      development.byScenario.fast === 1 &&
      development.byScenario.idle === 1 &&
      !development.coverageMet,
    "demo.sessions.coverage",
  );
}

const directory = await mkdtemp(join(tmpdir(), "signlab-synthetic-"));
try {
  await run(
    "private recording, annotation and session audit",
    () => startLocal({ comparisonRoot: directory }),
    async ({ page, server, step, traffic }) => {
      step("open the local session editor");
      await page.addInitScript(mockFolder);
      await page.goto(server.origin + "/#/sessions");
      await button(page, "Open recording").waitFor();
      await page.context().setOffline(true);
      const before = traffic.requests;
      await capture(page, step);
      await button(page, "Close session").click();
      await reviewExternal(page, step, directory);
      check(
        await page.evaluate(() => !window.__camera.audio && window.__camera.calls === 1),
        "demo.sessions.camera",
      );
      check(traffic.requests === before && !traffic.forbidden, "demo.sessions.network");
    },
    "chromium",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
