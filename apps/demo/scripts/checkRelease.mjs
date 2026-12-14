import { lstat, readFile, readdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { budgets, candidatePrefix, comparisonModels, sha256, tasks } from "./assets.mjs";

const { candidateBundle, staticAssets: limits } = budgets;
const forbidden = new Set([
  candidateBundle.manifestSha256,
  candidateBundle.modelSha256,
  // Keep excluding the retired PopSign GRU even if renamed.
  "sha256:eb53b637c35116f096694ab3bb5b2a1a0ae0c529ab53695716812c1816fbb4e7",
  ...Object.values(comparisonModels).map((model) => model.sha256),
  ...tasks.map((task) => task.sha256),
]);

// Read the same checked bytes that the loopback server will serve. Keep weights, task
// files, private staging directories and source maps outside the normal Vite build.
export async function staticFiles(root, { local = false } = {}) {
  const files = new Map();
  const size = { totalBytes: 0, javascriptBytes: 0, largestJavaScriptBytes: 0, wasmBytes: 0 };

  async function walk(path, prefix) {
    if (!(await lstat(path)).isDirectory()) throw new Error("demo.dist.path");
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const diskPath = join(path, entry.name);
      const url = prefix + "/" + entry.name;
      if (entry.isDirectory() && !/^\/(?:models|comparison)(?:\/|$)/i.test(url)) {
        await walk(diskPath, url);
        continue;
      }
      if (!entry.isFile() || !/\.(?:html|js|mjs|css|svg|woff2?|wasm|ico|png|webp)$/i.test(url)) {
        throw new Error("demo.dist.unexpected_file");
      }

      const length = (await lstat(diskPath)).size;
      size.totalBytes += length;
      if (size.totalBytes > limits.totalBytesMaximum) throw new Error("demo.dist.totalBytes");
      const extension = extname(url).toLowerCase();
      if (extension === ".js" || extension === ".mjs") {
        size.javascriptBytes += length;
        size.largestJavaScriptBytes = Math.max(size.largestJavaScriptBytes, length);
      }
      if (extension === ".wasm") size.wasmBytes += length;

      const bytes = await readFile(diskPath);
      if (!local && bytes.includes("__signlabBenchmark")) {
        throw new Error("demo.dist.benchmark");
      }
      if (
        forbidden.has(sha256(bytes)) ||
        (!local &&
          (bytes.includes(candidatePrefix) || bytes.includes(candidateBundle.manifestSha256)))
      ) {
        throw new Error("demo.dist.private_candidate");
      }
      files.set(url, bytes);
    }
  }

  await walk(root, "");
  if (!files.has("/index.html")) throw new Error("demo.dist.index_missing");
  for (const [metric, value] of Object.entries(size)) {
    if (!(value <= limits[metric + "Maximum"])) throw new Error("demo.dist." + metric);
  }
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await staticFiles(fileURLToPath(new URL("../dist/", import.meta.url)));
    console.log("Static release passed size and model exclusion checks.");
  } catch (error) {
    const reason = /^demo\.dist\.[A-Za-z_]+$/.test(error.message)
      ? error.message
      : "demo.dist.unavailable";
    console.error(`${reason}. Check the Vite build output.`);
    process.exitCode = 1;
  }
}
