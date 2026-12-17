import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createServer } from "vite";
import { privateDestination, syntheticAttempt } from "./pairedReplay.mjs";
import { expected } from "./synthetic.mjs";

// Exercise the real #64 parser and scorer with a synthetic inference adapter.
// CI needs neither private model files nor Chromium for these contract checks.
const loader = await createServer({
  configFile: false,
  envDir: false,
  logLevel: "silent",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const { pairedReplay } = await loader.ssrLoadModule("/benchmark/pairedReplayPage.mjs");
const { diagnosticExport } = await loader.ssrLoadModule("/src/accuracy/diagnosticExport.ts");

const models = Object.keys(expected);
const predictions = syntheticAttempt(1, "hello").clips[0].predictions;

function attempt(...args) {
  return { ...syntheticAttempt(...args), issues: ["private annotation"] };
}

function quiet(number, cue) {
  const source = attempt(number, cue, 0);
  const [frame] = attempt(number, cue).frames;
  source.frames.push({ ...frame, state: "inactive", xyz: null, retained: false, motion: null });
  return source;
}

function run(data, delta = 0) {
  const predict = async () =>
    predictions.map((p) => ({ ...p, score: p.score + delta, inferenceMs: 0.75 })).reverse();
  return pairedReplay(data, { predict }, new AbortController().signal);
}

test("pairs sparse original inputs by attempt and model, including extras, controls and misses", async () => {
  const file = diagnosticExport(
    [attempt(6, "idle"), attempt(4, "thank_you", 2), quiet(5, "yes")],
    models,
  );
  file.session = { hello: 1, no: 1, please: 1, thank_you: 1, yes: 1, idle: 1, movement: 0 };
  const result = await run(file);
  assert.equal(result.detector, "signlab-desktop-detection/1");
  assert.equal(result.originals["dense-459"], file.models[0].sha256.slice(7));
  assert.deepEqual(result.missing, { signs: 3, idle: 0, movement: 0 });
  const [sign, missed, idle] = result.attempts;
  assert.deepEqual(
    result.attempts.map((a) => a.number),
    [4, 5, 6],
  );
  assert.equal(sign.cue, "thank you");
  assert.equal(sign.clips.length, 2);
  assert.equal(missed.excluded, false);
  assert.deepEqual(missed.clips, []);
  assert.equal(idle.clips.length, 1);
  const clip = sign.clips[0];
  assert.deepEqual(clip.seq, file.attempts[1].clips[0].inputSeq);
  assert.deepEqual(
    clip.xyz,
    file.attempts[1].frames.slice(0, 10).map((f) => f.xyz),
  );
  assert.deepEqual(
    clip.time_us,
    clip.seq.map((seq) => seq * 33000),
  );
  assert.deepEqual(clip.predictions["lstm-417"], {
    label: "hello",
    score: expected["desktop-lstm"].score,
    inference_ms: 0.75,
  });
  assert.ok(!JSON.stringify(result).includes("private annotation"));
});

test("a prompt needs camera coverage even when it has no predictions", async () => {
  for (const cue of ["idle", "movement", "hello"]) {
    const empty = attempt(1, cue, 0);
    const before = quiet(2, cue);
    before.first++;
    const after = quiet(3, cue);
    after.first -= 2;
    after.last = after.first;
    const observed = quiet(4, cue);
    const file = diagnosticExport([empty, before, after, observed], models);
    const { attempts } = await run(file);
    assert.deepEqual(
      attempts.map((row) => row.excluded),
      [true, true, true, false],
    );
  }
});

test("an incomplete first clip cannot be replaced by a later complete one", async () => {
  const source = attempt(1, "no", 2);
  source.truncated = true;
  source.frames.shift();
  const [row] = (await run(diagnosticExport([source], models))).attempts;
  assert.equal(row.excluded, true);
  assert.equal(row.truncated, true);
  assert.equal(row.clips.length, 1);
  assert.equal(row.clips[0].seq[0], 120);
});

test("a missing later activation cannot silently improve control counts", async () => {
  for (const cue of ["idle", "movement", "hello"]) {
    const source = attempt(1, cue, 2);
    source.frames.pop();
    await assert.rejects(run(diagnosticExport([source], models)), /Incomplete visible clip/);
  }
});

test("requires pinned models, fixed preprocessing, exact membership and reproduced original scores", async () => {
  const file = diagnosticExport([attempt(1, "hello")], models);
  await assert.rejects(run(file, 0.1), /mismatch/);
  await assert.rejects(run({ ...file, purpose: "sealed" }), /Invalid diagnostic/);
  await assert.rejects(run({ ...file, preprocessing: {} }), /preprocessing/);
  const partial = attempt(1, "no");
  partial.clips[0].predictions = predictions.slice(1);
  await assert.rejects(run(diagnosticExport([partial], models.slice(1))), /pinned desktop/);
  await assert.rejects(run(diagnosticExport([partial], models)), /Missing original/);
  const changed = structuredClone(file);
  changed.models[0].sha256 = "sha256:" + "0".repeat(64);
  await assert.rejects(run(changed), /checkpoint hash/);
  file.attempts[0].clips[0].inputSeq[0]++;
  await assert.rejects(run(file), /membership/);
});

test("does not write private exports under a checkout", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "signlab-paired-replay-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "nested"));
  await assert.rejects(privateDestination(join(root, "nested", "out.json")), /checkout/);
});
