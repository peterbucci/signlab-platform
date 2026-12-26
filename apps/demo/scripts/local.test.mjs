import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  budgets,
  candidatePrefix,
  comparisonModels,
  loadHandTask,
  loadComparisons,
  readAsset,
  sha256,
} from "./assets.mjs";
import { staticFiles } from "./checkRelease.mjs";
import { buildSnapshot, serve, startLocal } from "./local.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "signlab-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<title>Preview</title>");
  return root;
}

test("missing hand task selects preview and untrusted hand files fail closed", async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, "pose_landmarker_lite.task"), "unused");
  assert.equal((await loadHandTask(root)).size, 0);
  await writeFile(join(root, "hand_landmarker.task"), "untrusted");
  await assert.rejects(loadHandTask(root), /demo.asset.integrity/);
});

test("the previous SignLab files alone can never enable recognition", async (t) => {
  const root = await fixture(t);
  for (const name of ["model.onnx", "manifest.json", "attention-gru.onnx", "unreviewed.onnx"])
    await writeFile(join(root, name), "ignored");
  const app = await startLocal({ comparisonRoot: root, taskRoot: root, bundleRoot: root });
  t.after(() => app.close());
  assert.equal(app.recognition, false);
  const status = await fetch(app.origin, { method: "HEAD" });
  assert.equal(status.headers.get("x-signlab-camera"), "preview");
  assert.deepEqual(app.comparisons, []);
  assert.equal(
    app.paths.some((path) => path.startsWith("/models/") || path.startsWith("/comparison/")),
    false,
  );
});

test("each desktop export must match its own reviewed bytes and digest", async (t) => {
  assert.deepEqual(Object.keys(comparisonModels), ["desktop-dense", "desktop-tcn", "desktop-lstm"]);
  for (const [id, spec] of Object.entries(comparisonModels)) {
    const root = await fixture(t);
    const file = join(root, id + ".onnx");
    for (const size of [1, spec.bytes, spec.bytes + 1]) {
      await writeFile(file, Buffer.alloc(size));
      await assert.rejects(loadComparisons(root), /demo.asset.integrity/);
    }
  }
});

test("only a recognition build receives the staged comparison IDs", async () => {
  const ids = ["desktop-dense"];
  for (const recognition of [true, false]) {
    const build = async ({ build, define }) => {
      assert.deepEqual(
        JSON.parse(define["import.meta.env.SIGNLAB_COMPARISONS"]),
        recognition ? ids : [],
      );
      await writeFile(join(build.outDir, "index.html"), "snapshot");
    };
    await buildSnapshot(build, recognition, false, false, ids);
  }
});

test("asset reads enforce size, digest, relative names and non-linked paths", async (t) => {
  const root = await fixture(t);
  const bytes = Buffer.from("synthetic");
  const spec = { size_bytes: bytes.length, sha256: sha256(bytes) };
  await mkdir(join(root, "golden"));
  await writeFile(join(root, "golden", "fixture"), bytes);
  assert.deepEqual(await readAsset(root, "golden/fixture", spec), bytes);
  await writeFile(join(root, "golden", "fixture"), Buffer.alloc(bytes.length));
  await assert.rejects(readAsset(root, "golden/fixture", spec), /demo.asset.integrity/);
  for (const name of ["../fixture", "/fixture", "a\\b", "a/./b", "x:stream", "a//b"]) {
    await assert.rejects(readAsset(root, name, spec), /demo.asset.path/);
  }
  await assert.rejects(readAsset(root, "index.html/fixture", spec), /demo.asset.path/);
  await assert.rejects(readAsset(root, "golden", spec), /demo.asset.path/);
  try {
    await symlink(join(root, "golden"), join(root, "link"), "junction");
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    t.diagnostic("Windows denied link creation. Non-directory and regular-file checks ran.");
    return;
  }
  await assert.rejects(readAsset(root, "link/fixture", spec), /demo.asset.path/);
});

test("release guard rejects candidate configuration, models and oversized chunks", async (t) => {
  const root = await fixture(t);
  for (const name of ["model.onnx", "landmarker.task", "manifest.json", "bundle.map"]) {
    const path = join(root, name);
    await writeFile(path, "invalid");
    await assert.rejects(staticFiles(root), /demo.dist.unexpected_file/);
    await rm(path);
  }
  const script = join(root, "app.js");
  await writeFile(script, "window.__signlabBenchmark = {}");
  await assert.rejects(staticFiles(root), /demo.dist.benchmark/);
  for (const config of [candidatePrefix, budgets.candidateBundle.manifestSha256]) {
    await writeFile(script, config);
    await assert.rejects(staticFiles(root), /demo.dist.private_candidate/);
  }
  await writeFile(script, Buffer.alloc(budgets.staticAssets.largestJavaScriptBytesMaximum + 1));
  await assert.rejects(staticFiles(root), /demo.dist.largestJavaScriptBytes/);
});

test("release and local builds reserve the comparison directory for verified assets", async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, "comparison"));
  await writeFile(join(root, "comparison", "desktop-dense.js"), "invalid");
  for (const local of [false, true]) {
    await assert.rejects(staticFiles(root, { local }), /demo.dist.unexpected_file/);
  }
});

test("staging removes temporary output after success, build failure or failed checks", async () => {
  for (const outcome of ["success", "build", "check"]) {
    let root;
    const build = async ({ build, define, publicDir }) => {
      root = build.outDir;
      assert.equal(publicDir, false);
      assert.equal(define["import.meta.env.VITE_SIGNLAB_TRUSTED_MODEL_MANIFEST_SHA256"], undefined);
      assert.equal(define["import.meta.env.VITE_SIGNLAB_MODEL_BUNDLE_URL"], undefined);
      await writeFile(join(root, "index.html"), "snapshot");
      if (outcome === "build") throw new Error("build failed");
      if (outcome === "check") await writeFile(join(root, "bad.task"), "unexpected");
    };
    const result = buildSnapshot(build, true);
    if (outcome === "success")
      assert.equal((await result).get("/index.html").toString(), "snapshot");
    else await assert.rejects(result, outcome === "build" ? /build failed/ : /unexpected_file/);
    await assert.rejects(lstat(root), { code: "ENOENT" });
  }
});

test("loopback serves only exact verified assets and closes idempotently", async (t) => {
  const root = await fixture(t);
  const loader = "vision_wasm_module_internal-123.js";
  await writeFile(join(root, loader), "export {}");
  const server = await serve(root, 0, { local: true });
  t.after(() => server.close());
  assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await writeFile(join(root, "index.html"), "changed");
  const home = await fetch(server.origin);
  assert.equal(await home.text(), "<title>Preview</title>");
  assert.equal(home.headers.get("cache-control"), "no-store");
  const url = "/" + loader + "?task=hand";
  assert.ok(server.paths.includes(url));
  const response = await fetch(server.origin + url);
  assert.match(response.headers.get("content-type"), /javascript/);
  assert.equal(await response.text(), "export {}");
  assert.equal((await fetch(server.origin, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(server.origin, { method: "POST" })).status, 405);
  for (const path of [
    "/" + loader + "?task=pose",
    "/comparison/attention-gru.onnx",
    "/comparison/desktop-dense.onnx",
    "/models/candidate/manifest.json",
    "/index.html?x=1",
    "/.env",
    "/not-found",
  ]) {
    assert.equal((await fetch(server.origin + path)).status, 404);
  }
  const external = { headers: { Origin: "https://example.invalid" } };
  assert.equal((await fetch(server.origin, external)).status, 403);
  const hostStatus = await new Promise((accept, reject) => {
    request(server.origin, { headers: { Host: "example.invalid" } }, (response) => {
      response.resume();
      accept(response.statusCode);
    })
      .on("error", reject)
      .end();
  });
  assert.equal(hostStatus, 403);
  await server.close();
  await assert.rejects(fetch(server.origin));
});
