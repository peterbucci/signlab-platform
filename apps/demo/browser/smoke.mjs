import { fileURLToPath } from "node:url";

import { serve } from "../scripts/local.mjs";
import { check, run, start, stop, waitMode } from "./checks.mjs";

const release = fileURLToPath(new URL("../dist/", import.meta.url));

await run(
  "model-free camera preview",
  () => serve(release),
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
