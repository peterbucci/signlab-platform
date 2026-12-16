import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { serve, startLocal } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

const release = fileURLToPath(new URL("../dist/", import.meta.url));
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
  async ({ page, server, step }) => {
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
    const example = page.getByRole("link", { name: "Try an example", exact: true });
    const hello = page.getByRole("heading", { level: 1, name: /hello/i });
    await page.goto(server.origin);
    await example.waitFor();
    await checkPublicPage(page);
    await example.click();
    await page.waitForURL("**/#/example");
    await hello.waitFor();
    await checkPublicPage(page);
    await page.reload();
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
    check(workers === 0, "demo.public.worker");
    check(unexpectedRequests === 0, "demo.public.network");
  },
  "chromium",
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
    await page.getByRole("link", { name: "Sessions", exact: true }).waitFor();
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
);
