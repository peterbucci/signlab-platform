import assert from "node:assert/strict";
import { test } from "node:test";

import models from "../resources/comparison-models-v1.json" with { type: "json" };
import { measurements } from "../src/performance/measurements.ts";
import { scoreReplay } from "../src/performance/replayScoring.ts";
import { qualify } from "./qualify.mjs";

// Build synthetic evidence using the production timing and matching contracts.
function pass({
  gap = false,
  source = true,
  signed = false,
  events = 1,
  frameRate = 20,
  frames = 60 * frameRate,
  jitterMs = 0,
  steady = 60_000,
} = {}) {
  const samples = [];
  const emit = (at, kind, fields = {}) => samples.push({ at, event: { kind, ...fields } });
  const ready = 1_500;
  emit(ready, "ready");
  for (let seq = 0; seq < frames; seq++) {
    const elapsed = (seq * 1000) / frameRate;
    const t = ready + elapsed;
    emit(t, "callback", {
      seq,
      mediaMs: elapsed + (gap && seq > 0 ? 51 : 0) + (seq % 2) * jitterMs,
      presented: source ? seq + 1 : undefined,
    });
    emit(t + 1, "captured", { seq });
    emit(t + 2, "dispatch", { seq });
    emit(t + 26, "landmark", { seq, processingMs: 22 });
    emit(t + 27, "detector", { seq, valid: true, usable: signed });
    if (signed && seq >= 10 && seq < 10 + events) {
      emit(t + 29, "finalized", { seq, endSeq: seq - 4 });
      for (const [index, kind] of ["request", "reply", "commit", "present"].entries())
        emit(t + 30 + index, kind, { requestId: seq });
    }
  }
  return measurements(samples, [], ready + steady);
}

const empty = pass(),
  approved = pass({ signed: true });
const emptyDesktop = pass({ frameRate: 30 }),
  approvedDesktop = pass({ frameRate: 30, signed: true });
const hash = "sha256:" + "a".repeat(64);
function benchmark() {
  const pairs = (sample) => Array.from({ length: 3 }, () => ({ cold: sample, warm: sample }));
  return {
    format: "signlab-browser-reference/3",
    visible: true,
    generatedSource: "paced-canvas",
    tracking: "hands-and-pose",
    browser: "Chromium 151.0",
    manifestSha256: hash,
    buildSha256: hash,
    requestedDelegate: "CPU",
    delegate: "CPU",
    forbiddenRequests: 0,
    camera: { width: 640, height: 480, frameRate: 20, secondsPerPass: 60 },
    workloads: { generated: { pairs: pairs(empty) }, approved: { pairs: pairs(approved) } },
  };
}

function desktopBenchmark(modelId = "desktop-dense") {
  const report = benchmark();
  report.format = "signlab-browser-desktop/2";
  delete report.manifestSha256;
  report.modelId = modelId;
  report.modelSha256 = models[modelId].sha256;
  report.camera.frameRate = 30;
  report.tracking = "single-hand";
  for (const pair of report.workloads.generated.pairs) pair.cold = pair.warm = emptyDesktop;
  for (const pair of report.workloads.approved.pairs) pair.cold = pair.warm = approvedDesktop;
  return report;
}

const intervals = Array.from({ length: 100 }, (_, i) => ({
  label: ["yes", "no", "hello", "thank_you", "please"][i % 5],
  startUs: i * 200_000,
  endUs: i * 200_000 + 100_000,
}));
const session = {
  sourceStartUs: 0,
  durationUs: 1_820_000_000,
  intervals: [...intervals, { startUs: 20_000_000, endUs: 1_820_000_000, label: "inactive" }],
};
const baseline = {
  decisions: intervals.map((x, id) => ({ ...x, id, presentedUs: x.endUs + 450_000 })),
};
function review(report, decisions = baseline.decisions) {
  const desktop = report.format === "signlab-browser-desktop/2";
  const frameRate = report.camera.frameRate;
  const playback = { ...session, sourceFrameRate: frameRate };
  const original = {
    ...baseline,
    sourceTimesUs: Array.from({ length: (session.durationUs * frameRate) / 1e6 }, (_, i) =>
      Math.round((i * 1e6) / frameRate),
    ),
  };
  const reference = scoreReplay(playback, original);
  const trial = scoreReplay(playback, { ...original, decisions }, original);
  return {
    format: desktop ? "signlab-device-evidence/2" : "signlab-device-evidence/1",
    reportSha256: qualify(report).reportSha256,
    approved: true,
    fixtureVersion: "v1",
    referenceVersion: "v1",
    probePassed: true,
    fallback: "cpu",
    fallbackTested: true,
    device: {
      tier: "reference",
      logicalCores: 8,
      memoryGiB: 16,
      powerMode: "balanced",
      os: "Windows",
    },
    comparisons: [
      {
        sessionSha256: hash,
        reference,
        trial,
        pass: pass({ frameRate, signed: true, events: decisions.length }),
        referencePass: pass({ frameRate, signed: true, events: baseline.decisions.length }),
        configuration: {
          visible: report.visible,
          browser: report.browser,
          tracking: report.tracking,
          buildSha256: report.buildSha256,
          ...(desktop
            ? {
                modelId: report.modelId,
                modelSha256: report.modelSha256,
                cameraTargetFps: frameRate,
                sourceFrameRate: frameRate,
              }
            : { manifestSha256: report.manifestSha256 }),
          requestedDelegate: report.requestedDelegate,
          delegate: report.delegate,
        },
      },
    ],
  };
}

test("desktop cards identify each pinned model and require independent approved evidence", () => {
  for (const id of Object.keys(models)) {
    const report = desktopBenchmark(id);
    assert.equal(qualify(report).status, "hold");
    const evidence = review(report);
    const card = qualify(report, evidence);
    assert.equal(card.status, "review");
    assert.equal(card.format, "signlab-device-scorecard/2");
    assert.equal(card.targetFps, 30);
    assert.equal(card.modelId, id);
    assert.equal(card.modelSha256, models[id].sha256);
    assert.equal(card.tracking, "single-hand");
    assert.ok(!("manifestSha256" in card));
    evidence.approved = false;
    assert.ok(qualify(report, evidence).blockers.includes("missing-approved-fixture"));
    evidence.format = "signlab-device-evidence/1";
    assert.throws(() => qualify(report, evidence), /qualification.evidence/);
  }
});

test("desktop grading enforces 30 FPS budgets and never substitutes a historical profile", () => {
  const report = desktopBenchmark();
  report.workloads.generated.pairs[0].warm = pass({ frameRate: 30, frames: 1710 });
  assert.equal(qualify(report, review(report)).status, "review");
  report.workloads.generated.pairs[1].warm = pass({ frameRate: 30, frames: 1709 });
  report.workloads.generated.pairs[2].warm = pass({ frameRate: 30, jitterMs: 18 });
  const card = qualify(report, review(report));
  assert.equal(card.status, "hold");
  assert.deepEqual(card.blockers.sort(), ["frame-gap", "throughput"]);
  report.camera.frameRate = 20;
  assert.ok(qualify(report).blockers.includes("camera-format"));
  report.tracking = "hands-and-pose";
  assert.ok(qualify(report).blockers.includes("unverified-configuration"));
  report.tracking = "single-hand";
  report.delegate = report.requestedDelegate = "GPU";
  assert.ok(qualify(report).blockers.includes("unverified-configuration"));
  report.modelSha256 = models["desktop-lstm"].sha256;
  assert.throws(() => qualify(report), /qualification.report/);
  report.modelId = "private-path";
  assert.throws(() => qualify(report), /qualification.report/);
});

test("a paired replay must match the model and use 30 Hz media on both passes", () => {
  const report = desktopBenchmark();
  const evidence = review(report);
  const { configuration, trial, reference } = evidence.comparisons[0];
  for (const key of ["modelId", "modelSha256"]) {
    configuration[key] = desktopBenchmark("desktop-tcn")[key];
    assert.ok(qualify(report, evidence).blockers.includes("replay-configuration"));
    configuration[key] = report[key];
  }
  for (const part of [configuration, trial, reference]) {
    part.sourceFrameRate = 20;
    assert.ok(qualify(report, evidence).blockers.includes("replay-frame-rate"));
    delete part.sourceFrameRate;
    assert.ok(qualify(report, evidence).blockers.includes("replay-frame-rate"));
    part.sourceFrameRate = 30;
  }
  configuration.cameraTargetFps = 20;
  assert.ok(qualify(report, evidence).blockers.includes("replay-frame-rate"));
});

test("archived 20 Hz evidence keeps the original scorecard and exposes aggregates only", () => {
  const report = benchmark();
  const evidence = review(report);
  delete evidence.comparisons[0].trial.sourceFrameRate;
  delete evidence.comparisons[0].reference.sourceFrameRate;
  evidence.device.name = "private-host";
  evidence.comparisons[0].trial.frame = "private-path";
  const card = qualify(report, evidence);
  assert.equal(card.status, "review");
  assert.equal(card.format, "signlab-device-scorecard/1");
  assert.equal(card.manifestSha256, hash);
  assert.equal(card.passes.length, 12);
  assert.equal(card.replay.referenceFalseActivations, 0);
  assert.equal(card.replay.worstSessionP95SignedMs, 450);
  assert.equal(card.replay.perPrompt[0].truths, 20);
  assert.ok(card.replay.perPrompt[0].recall95[0] < 1);
  assert.doesNotMatch(JSON.stringify(card), /private-/);
  evidence.comparisons[0].trial.sourceFrameRate = 30;
  assert.ok(qualify(report, evidence).blockers.includes("replay-frame-rate"));
});

test("prevents crossing build or tracking profiles and checks reference latency", () => {
  const report = benchmark();
  const evidence = review(report);
  const comparison = evidence.comparisons[0];
  comparison.configuration.tracking = "hands";
  comparison.reference.presentation.p95SignedUs = 451000;
  const card = qualify(report, evidence);
  assert.equal(card.status, "hold");
  assert.ok(card.blockers.includes("replay-configuration"));
  assert.ok(card.blockers.includes("annotated-latency"));
});
test("fast synthetic runs cannot satisfy device or real-sign requirements", () => {
  const report = benchmark();
  delete report.workloads.approved;
  report.delegate = "unverified";
  const card = qualify(report);
  assert.equal(card.status, "hold");
  assert.equal(card.replay, null);
  const unavailable = {
    ...report,
    format: "signlab-browser-unavailable/1",
    workloads: {},
    requestedDelegate: "GPU",
    delegate: "unavailable",
  };
  assert.ok(qualify(unavailable).blockers.includes("delegate-unavailable"));
  for (const code of [
    "missing-approved-pairs",
    "missing-annotated-comparison",
    "unverified-configuration",
    "missing-device",
  ])
    assert.ok(card.blockers.includes(code));
});

test("one slow or incomplete pass prevents a pass despite other fast runs", () => {
  const report = benchmark();
  report.workloads.generated.pairs[0].warm = pass({ steady: 65_000 });
  report.workloads.generated.pairs[2].cold = pass({ source: false, gap: true });
  report.workloads.approved.pairs[1].warm = empty;
  const evidence = review(report);
  const card = qualify(report, evidence);
  assert.equal(card.status, "hold");
  for (const code of [
    "missing-source-count",
    "throughput",
    "unreviewed-gaps",
    "missing-presentation",
  ])
    assert.ok(card.blockers.includes(code));
  assert.equal(card.largeGaps, 1);
  report.visible = false;
  assert.throws(() => qualify(report, evidence), /qualification.evidence/);
});

test("one additional missed sign blocks at exactly 99% agreement", () => {
  const report = benchmark();
  const evidence = review(report, baseline.decisions.slice(1));
  const card = qualify(report, evidence);
  assert.equal(card.replay.agreement, 0.99);
  assert.ok(card.blockers.includes("additional-errors"));
  assert.ok(card.blockers.includes("changed-events"));
});

test("late, missing and unpaired presentation samples cannot qualify", () => {
  const report = benchmark();
  const trial = baseline.decisions.map((x) => ({ ...x, presentedUs: x.endUs + 450_001 }));
  const evidence = review(report, trial);
  assert.ok(qualify(report, evidence).blockers.includes("annotated-latency"));
  const score = evidence.comparisons[0].trial;
  score.presentation = { count: 0, p95SignedUs: null };
  score.paired = null;
  const card = qualify(report, evidence);
  assert.ok(card.blockers.includes("missing-annotated-latency"));
  assert.ok(card.blockers.includes("missing-unloaded-reference"));
});

test("malformed data, fabricated rates and unsafe identifiers cannot become public evidence", () => {
  const report = benchmark();
  const evidence = review(report);
  evidence.comparisons.push(evidence.comparisons[0]);
  assert.throws(() => qualify(report, evidence), /qualification.duplicate/);
  evidence.comparisons.pop();
  evidence.comparisons[0].trial.correct = 0;
  assert.throws(() => qualify(report, evidence), /qualification.totals/);
  const warm = structuredClone(approved);
  report.workloads.approved.pairs[2].warm = warm;
  warm.frames.processedFps = 200;
  assert.throws(() => qualify(report), /qualification.counts/);
  report.browser = "Chromium C:/Users/example";
  assert.throws(() => qualify(report), /qualification.report/);
});

test("a matching score cannot hide expired or missing decisions in either playback", () => {
  const report = benchmark();
  const evidence = review(report);
  const entry = evidence.comparisons[0];
  entry.pass.gestures.requested++;
  assert.ok(qualify(report, evidence).blockers.includes("stale-or-missing-results"));
  entry.pass.gestures.requested--;
  entry.referencePass.gestures.late++;
  assert.ok(qualify(report, evidence).blockers.includes("stale-or-missing-results"));
  entry.referencePass.gestures.late--;
  entry.referencePass.timingMs.finalizationToPresentation.p95 = 101;
  entry.referencePass.timingMs.finalizationToPresentation.max = 101;
  assert.ok(qualify(report, evidence).blockers.includes("presentation"));
  delete entry.referencePass;
  assert.ok(qualify(report, evidence).blockers.includes("missing-playback-timing"));
});

test("a short negative clip can have no decisions, but cannot hide a late reply", () => {
  const report = benchmark();
  const evidence = review(report);
  const idle = {
    sourceStartUs: 0,
    durationUs: 100_000,
    intervals: [{ label: "inactive", startUs: 0, endUs: 100_000 }],
  };
  const silent = { sourceTimesUs: [0, 50_000], decisions: [] };
  const timing = pass({ frames: 2, steady: 100 });
  const other = {
    sessionSha256: "sha256:" + "b".repeat(64),
    configuration: evidence.comparisons[0].configuration,
    trial: scoreReplay(idle, silent, silent),
    reference: scoreReplay(idle, silent),
    pass: timing,
    referencePass: structuredClone(timing),
  };
  evidence.comparisons.push(other);
  assert.equal(qualify(report, evidence).status, "review");
  other.pass.gestures.late++;
  assert.ok(qualify(report, evidence).blockers.includes("stale-or-missing-results"));
  delete report.generatedSource;
  assert.ok(qualify(report).blockers.includes("unknown-source"));
});
