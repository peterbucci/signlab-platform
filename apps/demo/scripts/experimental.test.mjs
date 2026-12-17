import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import contract from "../resources/experimental-v1.json" with { type: "json" };
import { comparisonModels, sha256 } from "./assets.mjs";
import { loadExperiment } from "./experimental.mjs";
import { syntheticCandidate } from "./experimentalFixture.mjs";
import { buildSnapshot } from "./local.mjs";

const bytes = Buffer.from("synthetic");
const route = "/comparison/experimental.onnx";
const ids = ["desktop-dense"];

test("only an explicit verified snapshot can stage the private comparison", async (t) => {
  const options = await syntheticCandidate(t, bytes);
  const snapshot = (candidate, recognition = true, comparisons = ids) => {
    const build = async ({ build, define }) => {
      const hash = JSON.parse(define["import.meta.env.SIGNLAB_EXPERIMENTAL_SHA256"]);
      assert.equal(hash, candidate ? sha256(bytes).slice(7) : "");
      assert.ok(!JSON.stringify(define).includes(options.candidateRoot));
      assert.ok(!JSON.stringify(define).includes("selectionSha256"));
      await writeFile(join(build.outDir, "index.html"), "stage");
    };
    return buildSnapshot(build, recognition, false, false, comparisons, candidate);
  };
  assert.deepEqual([...(await snapshot()).keys()], ["/index.html"]);
  await assert.rejects(snapshot({ candidateRoot: options.candidateRoot }), /demo.candidate.setup/);
  await assert.rejects(
    snapshot({ candidateSha256: options.candidateSha256 }),
    /demo.candidate.setup/,
  );
  await assert.rejects(snapshot(options, false), /demo.candidate.setup/);
  await assert.rejects(snapshot(options, true, []), /demo.candidate.setup/);
  const files = await snapshot(options);
  assert.deepEqual([...files.keys()], ["/index.html", route]);
  assert.deepEqual(files.get(route), bytes);
  assert.deepEqual([...(await snapshot()).keys()], ["/index.html"]);
});

test("re-pinning an incompatible manifest cannot override the runtime contract", async (t) => {
  for (const change of [
    { format: "signlab-browser-candidate/2" },
    { id: "dense-459-42-v1" },
    { preprocessing: "signlab-desktop-preprocessing/1" },
    { planSha256: "a".repeat(64) },
    { recipe: "pos_vel_handscale_smooth_30f_v1" },
    { timingPolicy: "signlab-desktop-detection/2" },
    { requiredStreams: ["primary-hand", "pose"] },
    { labels: [...contract.labels].reverse() },
    { decisionPolicy: "first-maximum/2" },
    { input: { ...contract.input, shape: [1, 64, 126] } },
    { output: { ...contract.output, name: "classes" } },
    { sha256: comparisonModels["desktop-dense"].sha256.slice(7) },
    { file: "../model.onnx" },
    { source: { runSha256: "a".repeat(64) } },
    { source: null },
    { extra: true },
  ]) {
    const { candidateRoot, candidateSha256 } = await syntheticCandidate(t, bytes, change);
    await assert.rejects(loadExperiment(candidateRoot, candidateSha256), /demo.candidate.invalid/);
  }
});

test("missing, stale and corrupt private files fail closed", async (t) => {
  const { candidateRoot, candidateSha256 } = await syntheticCandidate(t, bytes);
  const check = () => loadExperiment(candidateRoot, candidateSha256);
  await assert.rejects(loadExperiment(candidateRoot, "0".repeat(64)), /demo.candidate.invalid/);
  const model = join(candidateRoot, "candidate.onnx");
  await writeFile(model, Buffer.alloc(bytes.length));
  await assert.rejects(check(), /demo.candidate.invalid/);
  await rm(model);
  await assert.rejects(check(), /demo.candidate.invalid/);
  await writeFile(model, bytes);
  const manifest = join(candidateRoot, "manifest.json");
  await writeFile(manifest, Buffer.alloc(8193));
  await assert.rejects(check(), /demo.candidate.invalid/);
  await rm(manifest);
  await assert.rejects(check(), /demo.candidate.invalid/);
});
