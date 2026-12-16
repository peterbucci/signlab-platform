import catalog from "../../resources/comparison-models-v1.json";
import { exactJson } from "../inference/candidateDecision";
import type { ReplayInference, ReplayPrediction } from "../inference/replayInference";
import { installedModels, type ModelId } from "../modelBundle/comparisonModels";
import {
  recipes,
  replayTimeline,
  sweepVersion,
  type DetectedClip,
  type Recipe,
} from "./boundaryDetector";
import { boundaryMetrics, type ScoredAttempt, type ScoredClip } from "./boundaryMetrics";
import type { DiagnosticAttempt, DiagnosticExport } from "./diagnosticImport";
import { scoreTolerance } from "./diagnosticReplay";

type Timeline = ReturnType<typeof replayTimeline>;
type Metrics = ReturnType<typeof boundaryMetrics>;
interface SweepResult {
  recipe: Recipe;
  metrics: Metrics;
  shortlisted: boolean;
}

interface Parity {
  passed: boolean;
  eligible: number;
  excluded: number;
  mismatches: number;
  boundaryMismatches: number;
  predictionMismatches: number;
  checkedClips: number;
  checkedPredictions: number;
  scoreTolerance: number;
}

function savedExclusion(attempt: DiagnosticAttempt) {
  for (const clip of attempt.clips) {
    if (!clip.inPrompt) continue;
    // A worker result does not establish that a user saw it. Never substitute
    // an extra prediction for an unobserved first one.
    if (clip.status !== "presented") return "visibility_unknown";
    if (!clip.inputComplete) return "input_incomplete";
    if (
      !installedModels.every((id) =>
        clip.predictions.some((p) => p.modelId === id && p.score !== null),
      )
    )
      return "prediction_incomplete";
  }
  return null;
}

function sameBoundaries(attempt: DiagnosticAttempt, detected: DetectedClip[]) {
  const saved = attempt.clips.filter((c) => c.inPrompt);
  return (
    saved.length === detected.length &&
    saved.every((clip, i) => {
      const actual = detected[i]!;
      return (
        clip.first === actual.first &&
        clip.last === actual.last &&
        clip.finalized === actual.finalized &&
        exactJson(clip.inputSeq, actual.inputSeq)
      );
    })
  );
}

// Compare every submitted score, including the first visible label, extras and
// negative windows. The import already checked the first-score summary against
// this same ordered list. Any unexplained difference stops the entire sweep.
function samePredictions(attempt: DiagnosticAttempt, clips: ScoredClip[], parity: Parity) {
  let matches = true;
  const saved = attempt.clips.filter((c) => c.inPrompt);
  clips.forEach(({ predictions }, i) => {
    parity.checkedClips++;
    for (const actual of predictions) {
      const expected = saved[i]!.predictions.find((p) => p.modelId === actual.modelId)!;
      parity.checkedPredictions++;
      if (
        actual.label !== expected.label ||
        Math.abs(actual.score - expected.score!) > scoreTolerance
      )
        matches = false;
    }
  });
  return matches;
}

// Keys are meaningful only within this immutable, deduplicated source timeline.
// Never retain a cache between files, or return individual scores or source IDs.
function clipScorer(data: DiagnosticExport, engine: ReplayInference, signal: AbortSignal) {
  const cache = new Map<string, readonly ReplayPrediction[]>();
  let hits = 0;
  async function score(clip: DetectedClip, frames: Timeline["frames"]): Promise<ScoredClip> {
    signal.throwIfAborted();
    const key = clip.inputSeq.join(",");
    let predictions = cache.get(key);
    if (predictions) hits++;
    else {
      const input = clip.inputSeq.map((seq) => {
        const frame = frames.get(seq)!;
        return { seq, timeUs: frame.timeUs, xyz: frame.xyz };
      });
      const replies = await engine.predict(input, data.preprocessing);
      predictions = replies;
      signal.throwIfAborted();
      if (
        predictions.length !== installedModels.length ||
        !installedModels.every((id) =>
          replies.some(
            (p) =>
              p.modelId === id &&
              catalog[id].labels.includes(p.label) &&
              Number.isFinite(p.score) &&
              p.score >= 0 &&
              p.score <= 1,
          ),
        )
      )
        throw new Error("boundary.predictions.invalid");
      cache.set(key, predictions);
    }
    const { first, trigger, last, finalized, waitUs } = clip;
    return { first, trigger, last, finalized, waitUs, predictions };
  }
  return { score, counts: () => ({ uniqueInputs: cache.size, hits }) };
}

async function scoreTimeline(
  data: DiagnosticExport,
  recipe: Recipe,
  scorer: ReturnType<typeof clipScorer>,
  signal: AbortSignal,
  parity: Parity,
  reference?: readonly ScoredAttempt[],
) {
  const timeline = replayTimeline(data, recipe);
  const scores: ScoredAttempt[] = [];
  for (const [i, attempt] of data.attempts.entries()) {
    signal.throwIfAborted();
    const { number, first, last } = attempt;
    // Assign AFTER replay. Neither prompt boundaries nor labels enter detection.
    // Starting the model input earlier must not change which prompt gets credit.
    const detected = timeline.clips.filter((c) => first <= c.trigger && c.trigger <= last);
    let exclusion =
      reference?.[i]?.exclusion ?? timeline.exclusion(attempt) ?? savedExclusion(attempt);
    const clips: ScoredClip[] = [];
    if (
      !reference &&
      !exclusion &&
      (timeline.traceMismatches(attempt) || !sameBoundaries(attempt, detected))
    ) {
      parity.boundaryMismatches++;
      exclusion = "baseline_mismatch";
    }
    if (!exclusion) {
      for (const clip of detected) clips.push(await scorer.score(clip, timeline.frames));
      if (!reference && !samePredictions(attempt, clips, parity)) {
        parity.predictionMismatches++;
        exclusion = "baseline_mismatch";
      }
    }
    scores.push({ number, exclusion, clips });
  }
  return scores;
}

// Only nominate a setting for fresh confirmation. Require equal coverage,
// improvement without a worse model total, both negative controls and no
// extra false triggers, misses, duplicates or increased p95 settling delay.
function qualifies({ models, simulatedWaitMs, baselineWaitMs }: Metrics, live: Metrics) {
  const wait = simulatedWaitMs.p95;
  if (wait === null || baselineWaitMs.p95 === null || wait > baselineWaitMs.p95) return false;
  return (
    models.every(({ overall, idle, movement, bySign }, i) => {
      const before = live.models[i]!;
      return (
        overall.matched === before.overall.matched &&
        bySign.every((row) => row.matched > 0) &&
        overall.gains >= overall.regressions &&
        overall.candidate.missed <= overall.baseline.missed &&
        overall.candidate.extra <= overall.baseline.extra &&
        idle.matched === before.idle.matched &&
        movement.matched === before.movement.matched &&
        [idle, movement].every(
          (c) => c.seconds !== null && c.candidate.falseActivations <= c.baseline.falseActivations,
        )
      );
    }) && models.some((m) => m.overall.gains > m.overall.regressions)
  );
}

function choose(results: SweepResult[], parity: Parity) {
  const net = (row: SweepResult) =>
    row.metrics.models.reduce((sum, { overall }) => sum + overall.gains - overall.regressions, 0);
  const best = results.filter((row) => row.shortlisted).sort((a, b) => net(b) - net(a))[0];
  if (best)
    return {
      selected: best.recipe.id,
      reason:
        "Nominate for fresh confirmation only. This setting had the largest net gain among eligible settings. Live detection is unchanged.",
    };
  const reason = parity.mismatches
    ? "Saved boundaries or model scores did not reproduce. No variants were run."
    : !parity.passed
      ? "No complete, visible baseline prediction could be verified. No variants were run."
      : "Keep the original detector. No variant improved recognition while meeting all coverage, false activation, duplicate, miss and delay checks.";
  return { selected: recipes[0]!.id, reason };
}

export async function benchmarkBoundaries(
  data: DiagnosticExport,
  inference: ReplayInference,
  signal: AbortSignal,
  progress?: (completed: number, total: number) => void,
) {
  signal.throwIfAborted();
  const ids = Object.keys(catalog) as ModelId[];
  const legacy = data.format === "signlab-guided-diagnostics/1";
  if (
    installedModels.length !== ids.length ||
    data.models.length !== ids.length ||
    !ids.every(
      (id) =>
        installedModels.includes(id) &&
        data.models.some(
          (model) => model.modelId === id && (legacy || model.sha256 === catalog[id].sha256),
        ),
    )
  )
    throw new Error("boundary.models.invalid");

  const parity: Parity = {
    passed: false,
    eligible: 0,
    excluded: 0,
    mismatches: 0,
    boundaryMismatches: 0,
    predictionMismatches: 0,
    checkedClips: 0,
    checkedPredictions: 0,
    scoreTolerance,
  };
  const scorer = clipScorer(data, inference, signal);
  const live = recipes[0]!;
  const reference = await scoreTimeline(data, live, scorer, signal, parity);
  parity.eligible = reference.filter((a) => a.exclusion === null).length;
  const total = data.session
    ? Object.values(data.session).reduce((sum, n) => sum + n, 0)
    : reference.length;
  parity.excluded = total - parity.eligible;
  parity.mismatches = parity.boundaryMismatches + parity.predictionMismatches;
  parity.passed = parity.mismatches === 0 && parity.checkedClips > 0;
  const baseline = boundaryMetrics(data, reference, reference);
  const results: SweepResult[] = [{ recipe: live, metrics: baseline, shortlisted: false }];
  progress?.(1, parity.passed ? recipes.length : 1);
  if (parity.passed)
    for (const recipe of recipes.slice(1)) {
      signal.throwIfAborted();
      const candidate = await scoreTimeline(data, recipe, scorer, signal, parity, reference);
      const metrics = boundaryMetrics(data, reference, candidate);
      results.push({ recipe, metrics, shortlisted: qualifies(metrics, baseline) });
      progress?.(results.length, recipes.length);
    }
  signal.throwIfAborted();
  return {
    format: "signlab-boundary-benchmark/1",
    sweepVersion,
    detector: data.detection.format,
    preprocessing: data.preprocessing.format,
    captureHashesVerified: !legacy,
    replayModels: ids.map((modelId) => ({ modelId, sha256: catalog[modelId].sha256 })),
    scope: "development",
    simulation: "causal",
    candidateVisibility: "assumed presented",
    browserLatencyMs: null,
    parity,
    cache: scorer.counts(),
    results,
    decision: choose(results, parity),
  };
}

export type BoundaryReport = Awaited<ReturnType<typeof benchmarkBoundaries>>;
