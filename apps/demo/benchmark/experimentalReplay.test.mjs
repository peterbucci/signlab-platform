import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

import { comparisonModels, sha256 } from "../scripts/assets.mjs";
import { pairedInputs } from "./experimentalReplay.mjs";

const hash = (bytes) => sha256(bytes).slice(7);

test("the reviewed manifest fixes the replay bytes and prompt order", () => {
  const replay = JSON.stringify({
    format: "signlab-paired-replay/1",
    purpose: "development",
    detector: "signlab-desktop-detection/1",
    originals: { "dense-459": comparisonModels["desktop-dense"].sha256.slice(7) },
    missing: { signs: 0, movement: 0, idle: 0 },
    attempts: [],
  });
  const manifest = JSON.stringify({ source: { replaySha256: hash(replay) } });
  const pin = hash(manifest);
  const references = JSON.stringify({
    format: "signlab-browser-parity/1",
    manifestSha256: pin,
    replaySha256: hash(replay),
    clips: [],
    absoluteTolerance: 1e-4,
  });
  assert.deepEqual(pairedInputs(manifest, pin, replay, references).attempts, []);
  assert.throws(() => pairedInputs(manifest, pin, replay + " ", references));
  assert.throws(() => pairedInputs(manifest, "0".repeat(64), replay, references));
  assert.throws(() => pairedInputs(manifest, pin, replay, references.replace(pin, "invalid")));
});

test("replay scores first guesses and rejects changed non-winning scores or incomplete parity", async (t) => {
  const vite = await createServer({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { experimentalReplay } = await vite.ssrLoadModule("/benchmark/experimentalReplayPage.mjs");
  const { scoreDesktop } = await vite.ssrLoadModule("/src/inference/candidateDecision.ts");
  const clip = {
    seq: [1],
    time_us: [0],
    xyz: [[1, 2, 3]],
    predictions: { "dense-459": { label: "hello", score: 1 } },
  };
  const prompt = (cue, clips) => ({ cue, clips, excluded: false, truncated: false });
  const attempts = [
    prompt("yes", [clip, clip]),
    prompt("hello", [clip]),
    prompt("no", []),
    prompt("movement", [clip]),
    prompt("idle", []),
  ];
  const scores = [0.1, 0.1, 0.1, 0.1, 0.6];
  const references = Array.from({ length: 4 }, () => ({ keras: scores, onnx: scores }));
  const worker = {
    async predict(frames) {
      assert.deepEqual(frames, [{ seq: 1, timeUs: 0, xyz: [1, 2, 3] }]);
      return {
        backend: "wasm",
        ...scoreDesktop([1, 0, 0, 0, 0]),
        experimental: { ...scoreDesktop(scores), inferenceMs: 1 },
        timings: { inferenceMs: 3 },
      };
    },
  };
  const run = (clips, absoluteTolerance = 1e-4) =>
    experimentalReplay(attempts, { clips, absoluteTolerance }, worker);
  const report = await run(references);
  assert.equal(report.improved, 1);
  assert.equal(report.regressed, 1);
  assert.equal(report.experimental.missed, 1);
  assert.equal(report.experimental.extra, 1);
  assert.equal(report.experimental.falseActivations, 1);
  assert.equal(report.original.inferenceMs.median, 2);
  assert.equal(report.controls.movement.activated, 1);
  assert.equal(report.controls.idle.activated, 0);
  assert.equal(report.parity.maximum.kerasBrowser, 0);
  await assert.rejects(run(references, 0.1), /tolerance/);
  await assert.rejects(run([...references, references[0]]), /Incomplete/);
  references[0].onnx = [0.11, 0.09, 0.1, 0.1, 0.6];
  await assert.rejects(run(references), /divergent/);
  references[0].keras = [1, 0, 0, 0, 0];
  await assert.rejects(run(references), /decision mismatch/);
});
