import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { budgets, candidatePrefix, loadAssets, loadComparisons, sha256 } from "./assets.mjs";
import { staticFiles } from "./checkRelease.mjs";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const host = "127.0.0.1";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".onnx": "application/onnx",
  ".md": "text/markdown; charset=utf-8",
};

// Only exact URLs in the verified in-memory snapshot are reachable, even on Windows.
async function listen(files, port) {
  // MediaPipe needs separate module identities to initialize the two task factories.
  for (const [url, bytes] of files) {
    if (url.includes("vision_wasm_module_internal") && url.endsWith(".js")) {
      files.set(url + "?task=hand", bytes);
      files.set(url + "?task=pose", bytes);
    }
  }
  let origin;
  const server = createServer((request, response) => {
    const { headers, method, url } = request;
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader(
      "Content-Security-Policy",
      "connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    if (
      `http://${headers.host}` !== origin ||
      (headers.origin && headers.origin !== origin) ||
      (headers["sec-fetch-site"] === "cross-site" && headers["sec-fetch-mode"] !== "navigate")
    ) {
      return response.writeHead(403).end();
    }
    if (method !== "GET" && method !== "HEAD") {
      return response.writeHead(405, { Allow: "GET, HEAD" }).end();
    }
    const route = url === "/" ? "/index.html" : url;
    const bytes = files.get(route);
    if (!bytes) return response.writeHead(404).end();
    response.writeHead(200, {
      "Content-Type": types[extname(route.split("?")[0])] ?? "application/octet-stream",
      "Content-Length": bytes.length,
    });
    response.end(method === "HEAD" ? undefined : bytes);
  });
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      origin = `http://${host}:${server.address().port}`;
      accept();
    });
  });
  return {
    origin,
    paths: ["/", ...files.keys()],
    async close() {
      if (!server.listening) return;
      const closed = new Promise((accept) => server.close(accept));
      server.closeAllConnections();
      await closed;
      files.clear();
    },
  };
}

export async function serve(root, port = 0) {
  return listen(await staticFiles(root), port);
}

export async function buildSnapshot(
  build,
  recognition,
  benchmark = false,
  profile = false,
  handOnly = false,
  comparisons = [],
) {
  const root = await mkdtemp(join(tmpdir(), "signlab-demo-"));
  try {
    await build({
      root: appRoot,
      logLevel: "silent",
      publicDir: false,
      build: { outDir: root, emptyOutDir: false },
      define: {
        "import.meta.env.SIGNLAB_COMPARISONS": JSON.stringify(recognition ? comparisons : []),
        "import.meta.env.SIGNLAB_HAND_ONLY": JSON.stringify(benchmark && handOnly),
        "import.meta.env.SIGNLAB_PROFILE": JSON.stringify(benchmark && profile),
        "import.meta.env.SIGNLAB_BENCHMARK": JSON.stringify(benchmark),
        "import.meta.env.VITE_SIGNLAB_MODEL_BUNDLE_URL": JSON.stringify(
          recognition ? candidatePrefix : "",
        ),
        "import.meta.env.VITE_SIGNLAB_TRUSTED_MODEL_MANIFEST_SHA256": JSON.stringify(
          recognition ? budgets.candidateBundle.manifestSha256 : "",
        ),
      },
    });
    return await staticFiles(root, { local: recognition });
  } finally {
    // The staged build is disposable. Model bytes never enter the temporary directory,
    // normal dist or browser scripts. Nothing on disk needs cleanup after startup.
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function startLocal({
  bundleRoot = process.env.SIGNLAB_BUNDLE_ROOT,
  taskRoot = process.env.SIGNLAB_TASK_ROOT,
  comparisonRoot = process.env.SIGNLAB_COMPARISON_ROOT,
  benchmark = false,
  profile = false,
  handOnly = false,
  port = 0,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("demo.port.invalid");
  if (handOnly && !benchmark) throw new Error("demo.tracking.benchmark_required");
  const assets = await loadAssets(
    resolve(appRoot, bundleRoot ?? "../../artifacts/story37-parity-bundle"),
    resolve(appRoot, taskRoot ?? "../../artifacts/mediapipe"),
    taskRoot === undefined,
    handOnly,
  );
  const recognition = assets.size > 0;
  const models = recognition
    ? await loadComparisons(
        resolve(appRoot, comparisonRoot ?? "../../artifacts/comparison"),
        handOnly,
      )
    : new Map();
  const comparisons = [...models.keys()];
  const { build } = await import("vite");
  const files = await buildSnapshot(build, recognition, benchmark, profile, handOnly, comparisons);
  // Identify the exact benchmark build separately from its private inputs.
  const buildSha256 = benchmark
    ? sha256(JSON.stringify([...files.keys()].sort().map((url) => [url, sha256(files.get(url))])))
    : undefined;
  for (const [route, bytes] of assets) files.set(route, bytes);
  for (const [id, bytes] of models) files.set(`/comparison/${id}.onnx`, bytes);
  return { ...(await listen(files, port)), recognition, comparisons, buildSha256 };
}

async function main() {
  const { values } = parseArgs({
    options: {
      "bundle-root": { type: "string" },
      "task-root": { type: "string" },
      "comparison-root": { type: "string" },
      port: { type: "string", default: "4176" },
    },
  });
  let app;
  let interrupted = false;
  const stop = async () => {
    interrupted = true;
    await app?.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  app = await startLocal({
    bundleRoot: values["bundle-root"],
    taskRoot: values["task-root"],
    comparisonRoot: values["comparison-root"],
    port: Number(values.port),
  });
  if (interrupted) return app.close();
  const mode = app.recognition ? "Verified local model" : "Preview only (local assets missing)";
  console.log(`${mode} — ${app.origin}/\nPress Ctrl+C to stop.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const reason = /^demo\.[A-Za-z_.]+$/.test(error.message)
      ? error.message
      : "demo.startup.failed";
    if (error.code === "EADDRINUSE") console.error("Port in use. Choose another with --port=...");
    else console.error(`${reason}. Check the local assets, dependencies and build.`);
    process.exitCode = 1;
  });
}
