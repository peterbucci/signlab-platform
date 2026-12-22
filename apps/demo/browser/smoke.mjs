import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { serve, startLocal } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

const release = fileURLToPath(new URL("../dist/", import.meta.url));
// The menu opens over the content and must never move the page or wrap its header.
async function compactNavigation(page, link, destination, touch) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const nav = page.getByRole("navigation", { name: "Main" });
  const header = page.locator("header");
  const height = await header.evaluate((el) => el.offsetHeight);
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  check(
    await menu.evaluate(
      (el) => el === document.activeElement && el.getAttribute("aria-expanded") === "false",
    ),
    "demo.menu.escape",
  );
  if (touch) await menu.tap();
  else await page.keyboard.press("Space");
  const target = nav.getByRole("link", { name: link, exact: true });
  await target.waitFor();
  check(
    height === (await header.evaluate((el) => el.offsetHeight)) &&
      (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
    "demo.menu.layout",
  );
  if (touch) await target.tap();
  else {
    await target.focus();
    await page.keyboard.press("Enter");
  }
  await page.waitForURL("**/#/" + destination);
  await page.locator("main h1:focus").waitFor();
  check((await menu.getAttribute("aria-expanded")) === "false", "demo.menu.close");
}

const localRoutes = ["/sessions", "/accuracy", "/replay", "/guide"];

async function checkPublicPage(page) {
  check(await page.evaluate(() => window.__camera.calls === 0), "demo.public.camera");
  check(await page.evaluate(() => !("__signlabBenchmark" in window)), "demo.public.recorder");
  check(
    (await page.locator('video, input[type="file"], a[download], [data-testid="mode"]').count()) ===
      0,
    "demo.public.privateControls",
  );
  check(
    (await page.getByRole("button", { name: /start camera|record session/i }).count()) === 0,
    "demo.public.cameraControls",
  );
  for (const route of localRoutes) {
    check((await page.locator(`a[href*="#${route}"]`).count()) === 0, "demo.public.privateLink");
  }
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "demo.public.overflow",
  );
}

await run(
  "public site without camera or research tools",
  () => serve(release),
  async ({ page, server, step, traffic }) => {
    let workers = 0;
    page.on("worker", () => workers++);
    // The shared context already limits URLs to exact paths in the release.
    // Reject even same-origin API calls to otherwise permitted static files.
    const resources = new Set(["document", "script", "stylesheet", "image", "font"]);
    let unexpectedRequests = 0;
    page.on("request", (request) => {
      if (!resources.has(request.resourceType())) unexpectedRequests++;
    });

    step("public home and camera-free example");
    await page.setViewportSize({ width: 320, height: 800 });
    const example = page.getByRole("link", { name: "Try the landmark demo", exact: true });
    const hello = page.getByRole("heading", { level: 1, name: /hello/i });
    await page.goto(server.origin);
    await example.waitFor();
    await checkPublicPage(page);
    await example.click();
    await page.waitForURL("**/#/demo");
    await hello.waitFor();
    await checkPublicPage(page);
    await page.reload();
    await hello.waitFor();
    await checkPublicPage(page);

    step("compact public navigation, history and help");
    await compactNavigation(page, "Research", "research", true);
    await checkPublicPage(page);
    await compactNavigation(page, "About", "about", false);
    await checkPublicPage(page);
    await page.goBack();
    await page
      .locator("main h1:focus")
      .filter({ hasText: /wrist motion/i })
      .waitFor();
    await page.setViewportSize({ width: 1024, height: 800 });
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "About" }).click();
    await page.getByRole("link", { name: "SignLab home" }).click();
    await example.waitFor();

    step("offline navigation, touch controls and playback without services");
    const requests = traffic.requests;
    await page.context().setOffline(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Hide lines" }).tap();
    check((await page.locator("figure polyline").count()) === 0, "demo.public.lines");
    await compactNavigation(page, "Studio", "studio", true);
    await page.getByRole("button", { name: "Check the camera" }).tap();
    await page.getByRole("status").filter({ hasText: "Recording" }).waitFor();
    await checkPublicPage(page);
    await compactNavigation(page, "Engineering", "engineering", true);
    await checkPublicPage(page);
    await compactNavigation(page, "Demo", "demo", true);
    await page.getByRole("button", { name: "Play illustration" }).tap();
    await page.waitForFunction(() => Number(document.querySelector("input").value) > 0);
    await page.getByRole("button", { name: "Pause illustration" }).tap();
    await page.getByRole("button", { name: "Restart" }).tap();
    check((await page.getByRole("slider").inputValue()) === "0", "demo.public.restart");
    await page.getByRole("button", { name: "Play illustration" }).tap();
    await compactNavigation(page, "Research", "research", true);
    await page.getByRole("button", { name: "Full set" }).tap();
    await page.getByRole("heading", { name: "694 total clips" }).waitFor();
    await page
      .getByRole("combobox", { name: "Hold constant" })
      .selectOption({ label: "Image path" });
    await page.locator(".study-row").filter({ hasText: "CNN + Transformer" }).waitFor();
    await checkPublicPage(page);
    await compactNavigation(page, "About", "about", true);
    await checkPublicPage(page);
    await page.getByRole("link", { name: "SignLab home" }).tap();
    await example.waitFor();
    check(traffic.requests === requests, "demo.public.offline");
    await page.context().setOffline(false);
    await page.goto("about:blank");
    await page.goto(server.origin + "/#/example");
    await hello.waitFor();
    await checkPublicPage(page);

    step("private bookmarks and direct requests");
    for (const route of localRoutes) {
      // Cold-load the hash so the previous page cannot satisfy the assertions.
      await page.goto("about:blank");
      await page.goto(server.origin + "/#" + route);
      await example.waitFor();
      await checkPublicPage(page);
      const response = await page.request.get(server.origin + route, { maxRedirects: 0 });
      check(response.status() === 404, "demo.public.privatePath");
    }
    step("cold study with storage and camera unavailable");
    await page.goto("about:blank");
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined });
      for (const key of ["indexedDB", "localStorage", "sessionStorage", "caches"]) {
        Object.defineProperty(window, key, {
          get() {
            throw new DOMException("Storage blocked", "SecurityError");
          },
        });
      }
    });
    await page.goto(server.origin + "/#/research");
    await page.getByRole("heading", { name: "693 shared clips" }).waitFor();
    await page.getByRole("combobox", { name: "Measure" }).selectOption("p95");
    await page.getByRole("heading", { name: "CPU 95th percentile" }).waitFor();
    check(await page.evaluate(() => !navigator.mediaDevices), "demo.public.deviceAbsent");

    check(workers === 0, "demo.public.worker");
    check(unexpectedRequests === 0, "demo.public.network");
  },
  "chromium",
  { hasTouch: true },
);

async function startPreview() {
  // Always exercise the local launcher without using installed private assets.
  const empty = await mkdtemp(join(tmpdir(), "signlab-preview-"));
  try {
    return await startLocal({ comparisonRoot: empty, taskRoot: empty });
  } finally {
    await rmdir(empty);
  }
}

await run(
  "local camera preview without installed models",
  startPreview,
  async ({ page, server, step }) => {
    let workers = 0;
    page.on("worker", () => workers++);

    step("preview with storage blocked");
    await page.addInitScript(() => {
      Object.defineProperty(window, "caches", {
        get() {
          throw new DOMException("Storage blocked", "SecurityError");
        },
      });
    });
    await page.goto(server.origin);
    await waitMode(page, "Preview only");
    await page.getByRole("link", { name: "Record & Annotate", exact: true }).waitFor();
    check(
      (await page.locator('a[href="#/accuracy"], a[href="#/replay"]').count()) === 0,
      "demo.preview.modelTools",
    );
    check(
      await page.evaluate(() => !("__signlabBenchmark" in window)),
      "demo.preview.unexpectedRecorder",
    );
    step("mobile camera layout");
    await page.setViewportSize({ width: 360, height: 800 });
    check(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "demo.preview.overflow",
    );
    step("compact local navigation and history");
    await page.setViewportSize({ width: 320, height: 800 });
    await compactNavigation(page, "Record & Annotate", "sessions", true);
    await page.getByRole("button", { name: "Open recording" }).waitFor();
    await page.goBack();
    await page.locator("main h1:focus").filter({ hasText: "Live Recognition" }).waitFor();
    await waitMode(page, "Preview only");
    step("permission denied");
    check(await page.evaluate(() => window.__camera.calls === 0), "demo.camera.automatic");
    await page.evaluate(() => {
      window.__camera.deny = true;
    });
    await page.getByRole("button", { name: "Start camera", exact: true }).click();
    await page.getByText(/camera permission was denied/i).waitFor();
    await page.evaluate(() => {
      window.__camera.deny = false;
    });

    step("preview retry and stop");
    await start(page, 1);
    await waitMode(page, "Preview only");
    await stop(page);

    step("restart and navigation");
    await start(page, 2);
    await stop(page, true);
    check(workers === 0, "demo.preview.unexpectedWorker");
  },
  undefined,
  { hasTouch: true },
);
