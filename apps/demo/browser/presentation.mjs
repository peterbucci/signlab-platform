import { mkdir, mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import axe from "axe-core";

import { serve, startLocal } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

const {
  values: { evidence },
} = parseArgs({ options: { evidence: { type: "string" } } });
if (evidence) await mkdir(evidence);

// Never use installed assets or a physical camera for presentation evidence.
async function preview() {
  const empty = await mkdtemp(join(tmpdir(), "signlab-layout-"));
  try {
    return await startLocal({ comparisonRoot: empty, taskRoot: empty });
  } finally {
    await rmdir(empty);
  }
}

async function audit(page, state) {
  const issues = await page.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    });
    return results.violations.map(({ id }) => id);
  });
  if (issues.length) console.error("Accessibility violations in", state, issues);
  check(issues.length === 0, "demo.layout.axe");

  const layout = await page.evaluate(() => {
    const controls = [...document.querySelectorAll("a, button, summary")];
    return {
      fits: document.documentElement.scrollWidth <= innerWidth,
      labels: controls.every(
        (el) =>
          !el.clientWidth ||
          (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
      ),
      reduced: document
        .getAnimations()
        .every((animation) => animation.effect.getTiming().duration <= 1),
      width: innerWidth,
    };
  });
  check(layout.fits, "demo.layout.overflow");
  check(layout.labels, "demo.layout.clipping");
  check(layout.reduced, "demo.layout.motion");
  if (evidence && [320, 1280].includes(layout.width)) {
    await page.screenshot({
      path: join(evidence, state + "-" + layout.width + ".png"),
      fullPage: true,
    });
  }
}

async function tabTo(page, target, limit = 1) {
  for (let count = 0; count < limit; count++) {
    await page.keyboard.press("Tab");
    check(
      await page.evaluate(() => {
        const el = document.activeElement;
        const style = getComputedStyle(el);
        return (
          el.matches(":focus-visible") &&
          style.outlineStyle !== "none" &&
          parseFloat(style.outlineWidth) >= 2 &&
          style.outlineColor !== "rgba(0, 0, 0, 0)"
        );
      }),
      "demo.layout.focus",
    );
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error("demo.layout.tabOrder");
}

function atSizes(exercise) {
  return async ({ page, step, server }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript({ content: axe.source });
    const cdp = await page.context().newCDPSession(page);
    // Halve the CSS viewport and double pixel density for the layout equivalent
    // of 200% desktop zoom. Pinch zoom would leave the layout viewport unchanged.
    for (const [width, height, deviceScaleFactor] of [
      [320, 800, 1],
      [568, 320, 1],
      [768, 1024, 1],
      [1280, 960, 1],
      [640, 480, 2],
    ]) {
      const stage = (name) => step(width + "px " + name);
      stage("load");
      await page.goto("about:blank");
      await page.setViewportSize({ width, height });
      if (deviceScaleFactor === 2) {
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor,
          mobile: false,
        });
      }
      await page.goto(server.origin);
      check(
        await page.evaluate(
          ([w, dpr]) =>
            innerWidth === w &&
            devicePixelRatio === dpr &&
            matchMedia("(prefers-reduced-motion: reduce)").matches,
          [width, deviceScaleFactor],
        ),
        "demo.layout.emulation",
      );
      await exercise(page, stage);
    }
  };
}

async function visit(page, stage) {
  stage("keyboard navigation");
  const example = page.getByRole("link", { name: "Try the landmark demo", exact: true });
  await example.waitFor();
  await audit(page, "overview");
  await tabTo(page, page.getByRole("link", { name: "Skip to content" }));
  await page.keyboard.press("Enter");
  await page.locator("main:focus").waitFor();
  await tabTo(page, example, 2);
  await page.keyboard.press("Enter");
  await page.locator("main h1:focus").waitFor();
  check(
    await page
      .locator(".steps b")
      .evaluateAll((numbers) =>
        numbers.every((number) => number.getBoundingClientRect().height < 32),
      ),
    "demo.layout.stepLabels",
  );
  const instructions = page.getByRole("status");
  const steps = page.getByRole("group", { name: "Gesture step" });
  const top = () => steps.evaluate((el) => el.getBoundingClientRect().top + scrollY);
  const initial = await top();
  for (const name of ["Start", "Move", "Finish"]) {
    stage(name);
    const button = steps.getByRole("button", { name });
    await tabTo(page, button);
    await page.keyboard.press("Space");
    await steps.getByRole("button", { name, pressed: true }).waitFor();
    check(Math.abs((await top()) - initial) < 1, "demo.layout.stepShift");
    if (name === "Move") {
      check(/outward/i.test(await instructions.innerText()), "demo.layout.instructions");
      await audit(page, "example");
    }
  }
  await tabTo(page, page.locator("summary"));
  await page.keyboard.press("Enter");
  await page.locator("details[open]").waitFor();
  await tabTo(page, page.getByRole("button", { name: "Play illustration" }));
  const slider = page.getByRole("slider");
  await tabTo(page, slider);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  check((await slider.inputValue()) === "0.1", "demo.layout.seek");
  await tabTo(page, page.getByRole("button", { name: "Restart" }));
  await tabTo(page, page.getByRole("button", { name: "Hide lines" }));
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show lines" }).waitFor();
  for (const name of ["Studio", "Engineering", "Research", "About"]) {
    stage(name);
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    if (await menu.isVisible()) {
      await menu.focus();
      await page.keyboard.press("Enter");
      if (name === "Studio") await audit(page, "menu");
    }
    const link = page.getByRole("navigation").getByRole("link", { name, exact: true });
    await link.focus();
    await page.keyboard.press("Enter");
    await page.locator("main h1:focus").waitFor();
    if (name === "Studio") {
      await tabTo(page, page.getByRole("button", { name: "Select the data" }));
      await tabTo(page, page.getByRole("button", { name: "Configure a run" }));
      await page.keyboard.press("Space");
      await page.getByRole("status").filter({ hasText: "Seeds" }).waitFor();
      await tabTo(page, page.getByRole("button", { name: "Next chapter" }), 3);
      await page.keyboard.press("Enter");
      await page.getByRole("status").filter({ hasText: "Independent test" }).waitFor();
    }
    await audit(page, name.toLowerCase());
    if (name === "Research") {
      const fixed = page.getByRole("combobox", { name: "Hold constant" });
      const metric = page.getByRole("combobox", { name: "Measure" });
      await tabTo(page, fixed);
      await page.keyboard.press("End");
      await page.locator(".study-row").filter({ hasText: "CNN + Transformer" }).waitFor();
      await tabTo(page, metric);
      await page.keyboard.press("ArrowDown");
      await page.getByRole("heading", { name: "CPU median" }).waitFor();
      await tabTo(page, page.getByRole("button", { name: "Matched clips" }));
      await tabTo(page, page.getByRole("button", { name: "Full set" }));
      await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: "694 total clips" }).waitFor();
      await tabTo(page, page.locator("summary").filter({ hasText: "Timing and size" }));
      await page.keyboard.press("Space");
      await page.locator("details[open]").waitFor();
      await audit(page, "research-full");
    }
  }
  check(await page.evaluate(() => window.__camera.calls === 0), "demo.layout.camera");
}

async function camera(page, stage) {
  await waitMode(page, "Preview only");
  const button = page.getByRole("button", { name: "Start camera", exact: true });
  const actions = page.locator(".camera-actions");
  const actionTop = async () =>
    actions.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const preview = document.querySelector(".live-demo .view").getBoundingClientRect();
      const separate = rect.top >= preview.bottom - 1 || rect.left >= preview.right - 1;
      const primary = el.querySelector("button:last-child").getBoundingClientRect();
      return separate && primary.bottom + scrollY <= innerHeight ? primary.top + scrollY : -1;
    });

  stage("idle");
  check(
    await button.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    "demo.layout.startBelowFold",
  );
  await tabTo(page, page.getByRole("button", { name: "Mirror", exact: true }), 8);
  await tabTo(page, button);
  const initial = await actionTop();
  check(initial >= 0, "demo.layout.cameraOverlap");
  check(
    await page
      .locator(".prediction")
      .evaluate(
        (el) => el.getAttribute("role") === "status" && el.getAttribute("aria-atomic") === "true",
      ),
    "demo.layout.decisionStatus",
  );
  check(
    await page
      .getByTestId("processed-frames")
      .evaluate(
        (el) =>
          !el.closest("[role=status], [role=alert], [aria-live]") &&
          el.closest("details")?.open === false,
      ),
    "demo.layout.frameAnnouncements",
  );
  await audit(page, "idle");

  stage("waiting for permission");
  await page.evaluate(() => {
    window.__camera.deny = true;
    const media = navigator.mediaDevices;
    const capture = media.getUserMedia;
    media.getUserMedia = async (constraints) => {
      media.getUserMedia = capture;
      await new Promise((resume) => {
        window.__camera.resume = resume;
      });
      return capture(constraints);
    };
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!window.__camera.resume);
  await page.getByRole("heading", { name: /Connecting camera/ }).waitFor();
  check(Math.abs((await actionTop()) - initial) < 1, "demo.layout.loadingShift");
  await audit(page, "loading");

  stage("permission denied");
  await page.evaluate(() => window.__camera.resume());
  await page
    .getByRole("alert")
    .filter({ hasText: /camera permission was denied/i })
    .waitFor();
  check(Math.abs((await actionTop()) - initial) < 1, "demo.layout.errorShift");
  await audit(page, "denied");

  stage("synthetic retry");
  await page.evaluate(() => {
    window.__camera.deny = false;
  });
  await start(page, 1);
  await page.getByRole("button", { name: "Stop camera", exact: true }).waitFor();
  check(Math.abs((await actionTop()) - initial) < 1, "demo.layout.cameraShift");
  await audit(page, "running");
  await stop(page);
  stage("camera help and tracking disclosure");
  await tabTo(page, page.getByRole("link", { name: "Camera Help" }));
  await tabTo(page, page.locator(".tracking-details summary"));
  await page.keyboard.press("Space");
  await page.getByTestId("processed-frames").waitFor();
}

const release = fileURLToPath(new URL("../dist/", import.meta.url));
await run("visitor layout and accessibility", () => serve(release), atSizes(visit), "chromium");
await run("camera layout and accessibility", preview, atSizes(camera), "chromium");
