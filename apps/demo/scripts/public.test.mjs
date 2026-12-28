import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, normalizePath } from "vite";

import { staticFiles } from "./checkRelease.mjs";
import { inspect, verify } from "./sitePackage.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("handoff rejects extra files, incomplete snapshots and changed policy", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "signlab-inspect-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extra = join(dir, ".env");
  await writeFile(extra, "synthetic");
  await assert.rejects(inspect(dir), /Unexpected release entry/);
  await rm(extra);
  await writeFile(join(dir, "_headers"), "/*\n  Permissions-Policy: camera=*\n");
  await assert.rejects(inspect(dir), /Invalid release entry/);
  assert.throws(() => verify(new Map()), /differs from reviewed inventory/);
});

test("private modules and inline assets cannot enter the visitor build", async () => {
  for (const [file, injection, reason] of [
    [
      "public/main.tsx",
      'void import("../modelBundle/experimental").then(console.log);',
      /outside the visitor application/,
    ],
    [
      "public/main.tsx",
      'void import("../app/Sessions").then(console.log);',
      /outside the visitor application/,
    ],
    [
      "ui/Controls.tsx",
      'void import("../app/Sessions").then(console.log);',
      /outside the visitor application/,
    ],
    [
      "public/main.tsx",
      'void import("../sessions/files.ts?raw").then(console.log);',
      /outside the visitor application/,
    ],
    [
      "public/main.tsx",
      'console.log(new URL("../sessions/session.ts?inline", import.meta.url));',
      /Unreviewed visitor asset/,
    ],
    [
      "public/main.tsx",
      'import "../../resources/public-study-v1.json?raw";',
      /Unreviewed public study/,
    ],
    [
      "public/main.tsx",
      'import "../../../../apps/studio/resources/grid.json";',
      /outside the visitor application/,
    ],
    ["resources/public-study-v1.json", '{"participant_id":"synthetic"}', /Unreviewed public study/],
    ["ui/controls.css", '@import "../app/sessionEditor.css";', /Unreviewed visitor asset/],
    ["public/visitor.css", '@import "../app/sessionEditor.css";', /Unreviewed visitor asset/],
  ]) {
    await assert.rejects(
      build({
        root,
        logLevel: "silent",
        build: { write: false },
        plugins: [
          {
            name: "test-inject-private-import",
            enforce: "pre",
            async load(id) {
              if (normalizePath(id).endsWith("/" + file)) {
                if (file.startsWith("resources/")) {
                  const data = JSON.parse(await readFile(id, "utf8"));
                  return JSON.stringify({ ...data, ...JSON.parse(injection) });
                }
                return injection + "\n" + (await readFile(id, "utf8"));
              }
            },
          },
        ],
      }),
      reason,
    );
  }
});

test("a public build rejects extra assets and private features in the entry chunk", async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), "signlab-public-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({ root, logLevel: "silent", build: { outDir, emptyOutDir: false } });
  const files = await staticFiles(outDir);
  assert.equal(files.size, 3);
  for (const name of ["lazy.js", "private.svg", "tracker.wasm", "sample.onnx"]) {
    const extra = join(outDir, "assets", name);
    await writeFile(extra, "synthetic");
    await assert.rejects(staticFiles(outDir), /demo.dist.(unreviewed_asset|unexpected_file)/);
    await rm(extra);
  }
  const entry = join(
    outDir,
    [...files.keys()].find((url) => url.endsWith(".js")),
  );
  const original = await readFile(entry);
  for (const marker of [
    "/sessions",
    "/accuracy",
    "/replay",
    "/api/jobs",
    "/comparison/experimental.onnx",
    "signlab-browser-candidate/1",
    "SIGNLAB_EXPERIMENTAL_SHA256",
    "dense-459-42-v2",
    "getUserMedia",
    "signlab-cross-validation/1",
    "signer_id",
    "participant_id",
    "validation_predictions",
    "checkpoint_path",
    "raw_landmarks",
    "legacy/runs.js",
    "showDirectoryPicker",
    "data:application/octet-stream;base64,AA==",
  ]) {
    await writeFile(entry, original + "\n// " + marker);
    await assert.rejects(staticFiles(outDir), /demo.dist.private_feature/);
  }
});
