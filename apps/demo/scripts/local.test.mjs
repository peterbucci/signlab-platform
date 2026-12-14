import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  budgets,
  candidatePrefix,
  comparisonModels,
  loadAssets,
  loadComparisons,
  readAsset,
  sha256,
  trackingTasks,
} from "./assets.mjs";
import { staticFiles } from "./checkRelease.mjs";
import { buildSnapshot, serve, startLocal } from "./local.mjs";

test("pose omission requires the audited classifier, feature plan and benchmark runner", async () => {
  const model = { role: "model", sha256: budgets.candidateBundle.modelSha256 };
  const feature = {
    role: "feature_plan",
    sha256: sha256(
      await readFile(new URL("../resources/hand-local-64-1.default.json", import.meta.url)),
    ),
  };
  const manifest = { assets: [model, feature] };
  assert.equal(trackingTasks(manifest, false).length, 2);
  assert.deepEqual(
    trackingTasks(manifest, true).map((task) => task.task_kind),
    ["hand_landmarker"],
  );
  for (const assets of [[feature], [model], [feature, { ...model, sha256: "changed" }]]) {
    assert.throws(() => trackingTasks({ assets }, true), /demo.tracking.incompatible/);
  }
  await assert.rejects(startLocal({ handOnly: true }), /demo.tracking.benchmark_required/);
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "signlab-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<title>Preview</title>");
  return root;
}

test("missing candidate selects preview, untrusted or oversized manifests fail before parsing", async (t) => {
  const root = await fixture(t);
  assert.equal((await loadAssets(root, root)).size, 0);
  const manifest = join(root, "manifest.json");
  await writeFile(manifest, "{}");
  await assert.rejects(loadAssets(root, root), /demo.asset.integrity/);
  await writeFile(manifest, Buffer.alloc(budgets.candidateBundle.manifestBytes));
  await assert.rejects(loadAssets(root, root), /demo.asset.integrity/);
  await writeFile(manifest, Buffer.alloc(budgets.candidateBundle.maximumBytes + 1));
  await assert.rejects(loadAssets(root, root), /demo.asset.integrity/);
});

test("comparison staging ignores unknown or absent exports and rejects tampered files", async (t) => {
  const root = await fixture(t);
  assert.deepEqual(Object.keys(comparisonModels).sort(), ["attention-gru", "desktop-dense"]);
  await writeFile(join(root, "unreviewed.onnx"), "unexpected");
  assert.equal((await loadComparisons(root)).size, 0);
  await writeFile(
    join(root, "attention-gru.onnx"),
    Buffer.alloc(comparisonModels["attention-gru"].bytes),
  );
  await assert.rejects(loadComparisons(root), /demo.asset.integrity/);
  // Hand-only experiments must never offer the pose-dependent GRU.
  assert.equal((await loadComparisons(root, true)).size, 0);
  await writeFile(join(root, "desktop-dense.onnx"), "mismatch");
  await assert.rejects(loadComparisons(root, true), /demo.asset.integrity/);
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
    await buildSnapshot(build, recognition, false, false, false, ids);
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
      assert.equal(
        JSON.parse(define["import.meta.env.VITE_SIGNLAB_TRUSTED_MODEL_MANIFEST_SHA256"]),
        budgets.candidateBundle.manifestSha256,
      );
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
  const server = await serve(root);
  t.after(() => server.close());
  assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await writeFile(join(root, "index.html"), "changed");
  const home = await fetch(server.origin);
  assert.equal(await home.text(), "<title>Preview</title>");
  assert.equal(home.headers.get("cache-control"), "no-store");
  for (const task of ["hand", "pose"]) {
    const url = "/" + loader + "?task=" + task;
    assert.ok(server.paths.includes(url));
    const response = await fetch(server.origin + url);
    assert.match(response.headers.get("content-type"), /javascript/);
    assert.equal(await response.text(), "export {}");
  }
  assert.equal((await fetch(server.origin, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(server.origin, { method: "POST" })).status, 405);
  for (const path of [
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
