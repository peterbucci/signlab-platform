// Grade one device/browser/configuration at a time. Never average away a failed pass.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { check } from "../browser/checks.mjs";
import models from "../resources/comparison-models-v1.json" with { type: "json" };
import historicalLimits from "./qualification.v1.json" with { type: "json" };
import desktopLimits from "./qualification.v2.json" with { type: "json" };
import { aggregatePass } from "./report.mjs";

const prompts = ["hello", "no", "please", "thank_you", "yes"];
const losses = [
  "replaced",
  "rejected",
  "captureFailed",
  "classificationDrop",
  "workerFailed",
  "canceled",
];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const isDigest = (s) => typeof s === "string" && /^sha256:[a-f0-9]{64}$/.test(s);
const digest = (value) =>
  "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

function completeResults(gestures, paint) {
  return (
    Object.values(gestures).every(count) &&
    gestures.late === 0 &&
    gestures.finalized === gestures.requested &&
    gestures.requested === gestures.replied &&
    gestures.replied === gestures.presented &&
    paint.count === gestures.presented
  );
}

function checkPlayback(raw, score, blockers, limits) {
  if (!raw) {
    blockers.add("missing-playback-timing");
    return;
  }
  const { gestures, timingMs } = aggregatePass(raw);
  const paint = timingMs.finalizationToPresentation;
  const { inactive, other, abstain } = score.kinds;
  check([inactive, other, abstain].every(count), "qualification.kinds");
  const decisions =
    score.correct +
    score.wrongLabel +
    score.duplicates +
    score.falseActivations +
    inactive +
    other +
    abstain;
  if (!completeResults(gestures, paint) || decisions !== gestures.presented)
    blockers.add("stale-or-missing-results");
  if (paint.p95 > limits.finalizationP95Ms) blockers.add("presentation");
}

function passCard(raw, workload, pair, mode, limits) {
  const { frames, gestures, timingMs } = aggregatePass(raw);
  const { startup, steady, gap, finalizationToPresentation: paint } = timingMs;
  const gapExceedsThreshold = gap.max > limits.gapReviewMs;
  const { processed, callbacks, source, missingCallbacks, lossPercent, processedFps, largeGaps } =
    frames;
  check(
    [...losses, "processed", "callbacks", "largeGaps"].every((k) => count(frames[k])) &&
      Object.values(gestures).every(count) &&
      callbacks === processed + losses.reduce((n, key) => n + frames[key], 0) &&
      processedFps === (1000 * processed) / steady &&
      gap.count === processed - 1 &&
      largeGaps <= gap.count &&
      gapExceedsThreshold === largeGaps > 0 &&
      paint.count === gestures.presented,
    "qualification.counts",
  );
  const blockers = [];
  if (source === null || missingCallbacks === null || lossPercent === null)
    blockers.push("missing-source-count");
  else {
    check(
      count(source) &&
        count(missingCallbacks) &&
        source === callbacks + missingCallbacks &&
        lossPercent === (100 * (source - processed)) / source,
      "qualification.source",
    );
    if (mode === "warm" && lossPercent > limits.maximumLossPercent) blockers.push("loss");
  }
  if (steady < limits.steadyMs) blockers.push("short-pass");
  if (startup > limits.startupMs[mode]) blockers.push("startup");
  if (mode === "warm" && processedFps < limits.minimumFps) blockers.push("throughput");
  if (!gap.count || gap.p95 > limits.gapP95Ms) blockers.push("frame-gap");
  if (!completeResults(gestures, paint)) blockers.push("stale-or-missing-results");
  if (workload === "approved" && !paint.count) blockers.push("missing-presentation");
  if (workload === "generated" && gestures.finalized > 0) blockers.push("unexpected-gesture");
  if (paint.p95 > limits.finalizationP95Ms) blockers.push("presentation");
  return {
    workload,
    pair,
    mode,
    frames,
    gestures,
    steadyMs: steady,
    startupMs: startup,
    gapMs: gap,
    finalizationToPresentationMs: paint,
    blockers,
  };
}

// Descriptive 95% Wilson interval. Repeated gestures from one signer are correlated.
function recallInterval(k, n) {
  if (!n) return null;
  const z = 1.96,
    p = k / n,
    denominator = n + z * z;
  const center = (k + (z * z) / 2) / denominator;
  const radius = (z * Math.sqrt(n * p * (1 - p) + (z * z) / 4)) / denominator;
  return [Math.max(0, center - radius), Math.min(1, center + radius)];
}

const eventKeys = ["truths", "correct", "wrongLabel", "misses", "duplicates"];
function promptCounts(score) {
  check(score.perPrompt.length === prompts.length, "qualification.prompts");
  const rows = prompts.map((label) => {
    const input = score.perPrompt.find((row) => row.label === label);
    const row = Object.fromEntries(eventKeys.map((k) => [k, input[k]]));
    check(
      Object.values(row).every(count) && row.truths === row.correct + row.wrongLabel + row.misses,
      "qualification.events",
    );
    return { label, ...row };
  });
  for (const key of eventKeys) check(sum(rows, key) === score[key], "qualification.totals");
  return rows;
}

function scoreCard(comparisons, blockers, report, limits) {
  if (!comparisons?.length) {
    blockers.add("missing-annotated-comparison");
    return null;
  }
  // A repeated playback of the same material does not increase annotation coverage.
  const seen = new Set();
  const records = comparisons.map((comparison) => {
    const { sessionSha256, trial, reference, configuration } = comparison;
    checkPlayback(comparison.pass, trial, blockers, limits);
    checkPlayback(comparison.referencePass, reference, blockers, limits);
    const desktop = report.format === "signlab-browser-desktop/2";
    const fields = [
      "visible",
      "browser",
      "buildSha256",
      ...(desktop ? ["modelId", "modelSha256"] : ["manifestSha256"]),
      "tracking",
      "requestedDelegate",
      "delegate",
    ];
    if (!fields.every((key) => configuration?.[key] === report[key]))
      blockers.add("replay-configuration");
    // Legacy 20 Hz scores predate explicit media rates. Never accept those for 30 Hz
    // qualification. Both sides must use the matching one-frame boundary tolerance.
    if (
      desktop
        ? configuration?.sourceFrameRate !== limits.frameRate ||
          configuration?.cameraTargetFps !== limits.frameRate ||
          trial.sourceFrameRate !== limits.frameRate ||
          reference.sourceFrameRate !== limits.frameRate
        : [trial, reference].some(
            (s) => s.sourceFrameRate !== undefined && s.sourceFrameRate !== 20,
          )
    )
      blockers.add("replay-frame-rate");
    check(isDigest(sessionSha256) && !seen.has(sessionSha256), "qualification.duplicate");
    seen.add(sessionSha256);
    for (const score of [trial, reference]) {
      check(
        score.format === "signlab-browser-replay/1" &&
          count(score.falseActivations) &&
          count(score.negativeUs),
        "qualification.score",
      );
      const coverage = score.coverage;
      if (
        coverage.complete !== true ||
        coverage.missingStart !== false ||
        coverage.missingEnd !== false ||
        coverage.gaps !== 0 ||
        score.unobserved !== 0
      )
        blockers.add("incomplete-playback");
    }
    const rows = promptCounts(trial);
    const baseline = promptCounts(reference);
    check(
      trial.negativeUs === reference.negativeUs &&
        rows.every((r, i) => r.truths === baseline[i].truths),
      "qualification.annotations",
    );
    if (
      rows.some((r, i) => r.misses > baseline[i].misses || r.duplicates > baseline[i].duplicates) ||
      trial.falseActivations > reference.falseActivations
    )
      blockers.add("additional-errors");
    const paired = trial.paired;
    if (!paired) blockers.add("missing-unloaded-reference");
    else {
      promptCounts(paired);
      check(
        count(paired.aligned) &&
          paired.aligned <= paired.correct &&
          paired.perPrompt.every((r) => count(r.aligned) && r.aligned <= r.correct) &&
          sum(paired.perPrompt, "aligned") === paired.aligned &&
          paired.truths - paired.misses + paired.duplicates + paired.extraTargets ===
            trial.truths - trial.misses + trial.duplicates + trial.falseActivations &&
          paired.truths ===
            reference.truths -
              reference.misses +
              reference.duplicates +
              reference.falseActivations &&
          paired.agreement === (paired.truths ? paired.aligned / paired.truths : null),
        "qualification.reference",
      );
      if (paired.misses || paired.duplicates || paired.extraTargets !== 0)
        blockers.add("changed-events");
    }
    const { p95SignedUs } = trial.presentation;
    for (const measured of [trial, reference]) {
      const { count: n, p95SignedUs } = measured.presentation;
      check(
        count(n) && (n === 0 ? p95SignedUs === null : Number.isSafeInteger(p95SignedUs)),
        "qualification.latency",
      );
      if (n !== measured.truths - measured.misses || (measured.truths && !n))
        blockers.add("missing-annotated-latency");
      if (p95SignedUs > limits.annotatedEndP95Ms * 1000) blockers.add("annotated-latency");
    }
    return {
      rows,
      baseline,
      negativeUs: trial.negativeUs,
      falseActivations: trial.falseActivations,
      referenceEvents: paired?.truths ?? 0,
      aligned: paired?.aligned ?? 0,
      p95SignedUs,
    };
  });
  const perPrompt = prompts.map((label, index) => {
    const rows = records.map((r) => r.rows[index]);
    const totals = Object.fromEntries(eventKeys.map((key) => [key, sum(rows, key)]));
    const { truths, correct } = totals;
    const baseline = records.map((r) => r.baseline[index]);
    return {
      label,
      ...totals,
      reference: Object.fromEntries(eventKeys.map((key) => [key, sum(baseline, key)])),
      recall: truths ? correct / truths : null,
      recall95: recallInterval(correct, truths),
    };
  });
  const events = sum(perPrompt, "truths");
  const negativeMinutes = sum(records, "negativeUs") / 60_000_000;
  if (
    events < limits.minimumEvents ||
    negativeMinutes < limits.minimumNegativeMinutes ||
    perPrompt.some((p) => !p.truths)
  )
    blockers.add("insufficient-annotation-coverage");
  const referenceEvents = sum(records, "referenceEvents");
  const agreement = referenceEvents ? sum(records, "aligned") / referenceEvents : null;
  if (agreement === null || agreement < limits.minimumAgreement)
    blockers.add("reference-agreement");
  const latencies = records.map((r) => r.p95SignedUs).filter((v) => v !== null);
  return {
    events,
    negativeMinutes,
    perPrompt,
    falseActivations: sum(records, "falseActivations"),
    referenceEvents,
    agreement,
    worstSessionP95SignedMs: latencies.length ? Math.max(...latencies) / 1000 : null,
    referenceFalseActivations: sum(
      comparisons.map((c) => c.reference),
      "falseActivations",
    ),
  };
}

function hardware(device) {
  if (!device) return null;
  const { tier, logicalCores, memoryGiB, powerMode, os } = device;
  check(
    ["reference", "slower"].includes(tier) &&
      count(logicalCores) &&
      logicalCores > 0 &&
      count(memoryGiB) &&
      memoryGiB > 0 &&
      ["balanced", "performance", "saver"].includes(powerMode) &&
      ["Windows", "Linux", "macOS"].includes(os),
    "qualification.hardware",
  );
  return { tier, logicalCores, memoryGiB, powerMode, os };
}

export function qualify(report, evidence) {
  const { format, browser, buildSha256, manifestSha256, camera, workloads } = report;
  const desktop = format === "signlab-browser-desktop/2";
  const limits = desktop ? desktopLimits : historicalLimits;
  const { modelId, modelSha256 } = report;
  check(
    (desktop
      ? typeof modelId === "string" &&
        Object.hasOwn(models, modelId) &&
        modelSha256 === models[modelId].sha256
      : (format === "signlab-browser-reference/3" || format === "signlab-browser-unavailable/1") &&
        isDigest(manifestSha256)) &&
      isDigest(buildSha256) &&
      typeof browser === "string" &&
      /^(Chromium|Firefox|WebKit) [0-9]+(?:\.[0-9]+){1,3}$/.test(browser),
    "qualification.report",
  );
  const reportSha256 = digest(report);
  const blockers = new Set();
  const passes = [];
  if (report.visible !== true) blockers.add("missing-visible-run");
  if (report.forbiddenRequests !== 0) blockers.add("network-isolation");
  if (!count(camera.secondsPerPass) || camera.secondsPerPass * 1000 < limits.steadyMs)
    blockers.add("short-pass");
  const frameRate = desktop ? limits.frameRate : 20;
  if (camera.width !== 640 || camera.height !== 480 || camera.frameRate !== frameRate)
    blockers.add("camera-format");
  const generatedSource = ["canvas", "paced-canvas", "chromium-camera"].includes(
    report.generatedSource,
  )
    ? report.generatedSource
    : null;
  if (!generatedSource) blockers.add("unknown-source");
  const profiles = desktop ? ["single-hand"] : ["hands", "hands-and-pose"];
  const tracking = profiles.includes(report.tracking) ? report.tracking : null;
  const requestedDelegate = ["CPU", "GPU"].includes(report.requestedDelegate)
    ? report.requestedDelegate
    : null;
  const delegate = ["CPU", "GPU", "unverified", "unavailable"].includes(report.delegate)
    ? report.delegate
    : null;
  if (format === "signlab-browser-unavailable/1") blockers.add("delegate-unavailable");
  if (
    !tracking ||
    !requestedDelegate ||
    requestedDelegate !== delegate ||
    (desktop && delegate !== "CPU")
  )
    blockers.add("unverified-configuration");
  for (const workload of ["generated", "approved"]) {
    const pairs = workloads[workload]?.pairs ?? [];
    check(Array.isArray(pairs), "qualification.pairs");
    if (pairs.length < limits.pairs) blockers.add("missing-" + workload + "-pairs");
    for (const [index, pair] of pairs.entries()) {
      for (const mode of ["cold", "warm"]) {
        const card = passCard(pair[mode], workload, index + 1, mode, limits);
        passes.push(card);
        for (const reason of card.blockers) blockers.add(reason);
      }
    }
  }
  if (evidence !== undefined)
    check(
      evidence?.format === (desktop ? "signlab-device-evidence/2" : "signlab-device-evidence/1") &&
        evidence.reportSha256 === reportSha256,
      "qualification.evidence",
    );
  const device = hardware(evidence?.device);
  if (!device) blockers.add("missing-device");
  // Keep individual recording hashes and private manifest identifiers out of public scorecards.
  const version = (v) =>
    typeof v === "string" && /^v\d{1,6}(?:\.\d{1,6}){0,2}$/.test(v) ? v : null;
  const fixtureVersion = version(evidence?.fixtureVersion);
  const referenceVersion = version(evidence?.referenceVersion);
  if (!fixtureVersion || evidence?.approved !== true) blockers.add("missing-approved-fixture");
  if (!referenceVersion) blockers.add("missing-reference-version");
  const fallback = ["cpu", "retry"].includes(evidence?.fallback) ? evidence.fallback : null;
  if (!fallback || evidence?.fallbackTested !== true) blockers.add("missing-fallback-test");
  if (evidence?.probePassed !== true) blockers.add("missing-browser-check");
  const largeGaps = sum(
    passes.map((p) => p.frames),
    "largeGaps",
  );
  if (largeGaps && evidence?.investigatedGaps !== largeGaps) blockers.add("unreviewed-gaps");
  const replay = scoreCard(evidence?.comparisons, blockers, report, limits);
  return {
    format: desktop ? "signlab-device-scorecard/2" : "signlab-device-scorecard/1",
    status: blockers.size ? "hold" : "review",
    blockers: [...blockers],
    reportSha256,
    device,
    browser,
    generatedSource,
    buildSha256,
    ...(desktop ? { modelId, modelSha256, targetFps: frameRate } : { manifestSha256 }),
    tracking,
    requestedDelegate,
    delegate,
    fallback,
    fixtureVersion,
    referenceVersion,
    largeGaps,
    passes,
    replay,
  };
}

if (import.meta.main) {
  try {
    const [report, evidence, ...extra] = process.argv.slice(2);
    check(report && !extra.length, "qualification.arguments");
    const read = async (path) => JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
    const card = qualify(await read(report), evidence ? await read(evidence) : undefined);
    console.log(JSON.stringify(card, null, 2));
    if (card.status === "hold") process.exitCode = 1;
  } catch {
    console.error("Qualification input missing, incompatible or invalid.");
    process.exitCode = 2;
  }
}
