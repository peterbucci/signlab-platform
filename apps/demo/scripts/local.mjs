import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { loadHandTask, loadComparisons, sha256 } from "./assets.mjs";
import { staticFiles } from "./checkRelease.mjs";
import { loadExperiment } from "./experimental.mjs";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const host = "127.0.0.1";
const experimentRoute = "/comparison/experimental.onnx";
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
async function listen(files, port, cameraMode) {
  // The hand landmarker requests its own module identity.
  for (const [url, bytes] of files) {
    if (url.includes("vision_wasm_module_internal") && url.endsWith(".js")) {
      files.set(url + "?task=hand", bytes);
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
    if (cameraMode && method === "HEAD" && url === "/") {
      response.setHeader("X-SignLab-Camera", cameraMode);
    }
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

export async function serve(root, port = 0, options) {
  return listen(await staticFiles(root, options), port);
}

export async function buildSnapshot(
  build,
  recognition,
  benchmark = false,
  profile = false,
  comparisons = [],
  { candidateRoot, candidateSha256 } = {},
) {
  if (Object.keys(process.env).some((key) => key.toUpperCase().startsWith("VITE_SIGNLAB_"))) {
    throw new Error("demo.environment.invalid");
  }
  let experiment;
  if (candidateRoot !== undefined || candidateSha256 !== undefined) {
    if (!candidateRoot || !candidateSha256 || !recognition || !comparisons.length) {
      throw new Error("demo.candidate.setup");
    }
    experiment = await loadExperiment(resolve(appRoot, candidateRoot), candidateSha256);
  }
  const { default: react } = await import("@vitejs/plugin-react");
  const root = await mkdtemp(join(tmpdir(), "signlab-demo-"));
  try {
    await build({
      // The local app is a separate entry in a disposable directory, never a
      // mode, URL or environment switch in the public application.
      configFile: false,
      envDir: false,
      plugins: [
        react(),
        {
          name: "signlab-local-entry",
          transformIndexHtml: {
            order: "pre",
            handler(html) {
              if (!html.includes("/src/public/main.tsx")) throw new Error("demo.entry.invalid");
              return html.replace("/src/public/main.tsx", "/src/main.tsx");
            },
          },
        },
      ],
      root: appRoot,
      logLevel: "silent",
      publicDir: false,
      build: { outDir: root, emptyOutDir: false },
      define: {
        "import.meta.env.SIGNLAB_COMPARISONS": JSON.stringify(recognition ? comparisons : []),
        "import.meta.env.SIGNLAB_EXPERIMENTAL_SHA256": JSON.stringify(experiment?.sha256 ?? ""),
        "import.meta.env.SIGNLAB_EXPERIMENTAL_BYTES": JSON.stringify(
          String(experiment?.model.length ?? 0),
        ),
        "import.meta.env.SIGNLAB_HAND_ONLY": JSON.stringify(recognition),
        "import.meta.env.SIGNLAB_PROFILE": JSON.stringify(benchmark && profile),
        "import.meta.env.SIGNLAB_BENCHMARK": JSON.stringify(benchmark),
      },
    });
    const files = await staticFiles(root, { local: true });
    if (experiment) files.set(experimentRoute, experiment.model);
    return files;
  } finally {
    // The staged build is disposable. Model bytes never enter the temporary directory,
    // normal dist or browser scripts. Nothing on disk needs cleanup after startup.
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function startLocal({
  taskRoot = process.env.SIGNLAB_TASK_ROOT,
  comparisonRoot = process.env.SIGNLAB_COMPARISON_ROOT,
  candidateRoot,
  candidateSha256,
  benchmark = false,
  profile = false,
  port = 0,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("demo.port.invalid");
  // Stale PopSign files cannot enable recognition, including on a machine
  // with no original desktop exports installed.
  const models = await loadComparisons(
    resolve(appRoot, comparisonRoot ?? "../../artifacts/comparison"),
  );
  const assets = models.size
    ? await loadHandTask(
        resolve(appRoot, taskRoot ?? "../../artifacts/mediapipe"),
        taskRoot === undefined,
      )
    : new Map();
  const recognition = assets.size > 0;
  const comparisons = recognition ? [...models.keys()] : [];
  const { build } = await import("vite");
  const files = await buildSnapshot(build, recognition, benchmark, profile, comparisons, {
    candidateRoot,
    candidateSha256,
  });
  // Identify the exact benchmark build separately from its private inputs.
  const buildSha256 = benchmark
    ? sha256(
        JSON.stringify(
          [...files.keys()]
            .filter((url) => url !== experimentRoute)
            .sort()
            .map((url) => [url, sha256(files.get(url))]),
        ),
      )
    : undefined;
  for (const [route, bytes] of assets) files.set(route, bytes);
  for (const id of comparisons) files.set(`/comparison/${id}.onnx`, models.get(id));
  const server = await listen(files, port, recognition ? "recognition" : "preview");
  return { ...server, recognition, comparisons, buildSha256 };
}

async function main() {
  const { values } = parseArgs({
    options: {
      "task-root": { type: "string" },
      "comparison-root": { type: "string" },
      "candidate-root": { type: "string" },
      "candidate-sha256": { type: "string" },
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
    taskRoot: values["task-root"],
    comparisonRoot: values["comparison-root"],
    candidateRoot: values["candidate-root"],
    candidateSha256: values["candidate-sha256"],
    port: Number(values.port),
  });
  if (interrupted) return app.close();
  const mode = app.recognition ? "Verified local model" : "Preview only (local assets missing)";
  if (app.paths.includes(experimentRoute))
    console.log("Experimental comparison available in Live Recognition.");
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
