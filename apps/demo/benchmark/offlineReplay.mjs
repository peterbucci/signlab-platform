// Both private replay entries use the same in-memory allowlist and offline browser.
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

import { comparisonModels, loadComparisons } from "../scripts/assets.mjs";
import { buildSnapshot } from "../scripts/local.mjs";

const defaultModels = fileURLToPath(new URL("../../../artifacts/comparison/", import.meta.url));

export async function openOfflineReplay(browser, comparisonRoot, candidate) {
  const models = await loadComparisons(
    resolve(comparisonRoot ?? process.env.SIGNLAB_COMPARISON_ROOT ?? defaultModels),
  );
  if (
    candidate ? !models.has("desktop-dense") : models.size !== Object.keys(comparisonModels).length
  )
    throw new Error("Missing originals");
  const entry = candidate
    ? "/benchmark/experimentalReplayPage.mjs"
    : "/benchmark/pairedReplayPage.mjs";
  const files = await buildSnapshot(
    (options) =>
      build({
        ...options,
        plugins: [
          ...options.plugins,
          {
            name: "paired-replay-entry",
            transformIndexHtml: {
              order: "pre",
              handler: (html) => html.replace("/src/main.tsx", entry),
            },
          },
        ],
      }),
    true,
    false,
    false,
    [...models.keys()],
    candidate,
  );
  for (const [id, bytes] of models) files.set("/comparison/" + id + ".onnx", bytes);

  // Fulfill only known assets from memory. No listener, task downloads or camera.
  const origin = "http://127.0.0.1";
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  let rejected = false;
  await context.routeWebSocket("**/*", (socket) => {
    rejected = true;
    return socket.close();
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = files.get(url.pathname);
    if (!body || request.method() !== "GET" || url.origin !== origin || url.search) {
      rejected = true;
      return route.abort();
    }
    const types = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".mjs": "text/javascript",
      ".wasm": "application/wasm",
    };
    return route.fulfill({
      body,
      contentType: types[extname(url.pathname)] ?? "application/octet-stream",
    });
  });
  const page = await context.newPage();
  await page.goto(origin + "/index.html");
  await page.evaluate(() => window.preparePairedReplay());
  files.clear();
  return {
    page,
    checkRequests() {
      if (rejected) throw new Error("Unexpected request");
    },
  };
}
