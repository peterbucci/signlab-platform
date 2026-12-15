import { exactJson } from "../inference/candidateDecision";
import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import { isDesktopModel, type ModelId } from "../modelBundle/comparisonModels";
import type { ReviewAttempt } from "./attemptReview";
import type { ReviewEntry } from "./boundaryReview";
import { gestures, summarize, type AccuracyReport, type CompletedPrompt } from "./guidedTest";
import type { InvalidReason } from "./observationQuality";
import { pairedEvidence, type Evidence, type Exclusion } from "./pairEligibility";

function counters() {
  return {
    attempts: 0,
    correct: 0,
    wrong: 0,
    missed: 0,
    extra: 0,
    pairs: 0,
    automaticCorrect: 0,
    reviewedCorrect: 0,
    pairedMisses: 0,
    improved: 0,
    worsened: 0,
    unchanged: 0,
    recoveredMisses: 0,
    boundarySensitive: 0,
    persistentWrong: 0,
    ambiguous: 0,
    exploratory: 0,
    excluded: 0,
    invalidClips: 0,
    tracking: { flagged: 0, noFrames: 0, noHand: 0, handLoss: 0, gap: 0, reset: 0 },
    invalidReasons: {
      invalid: 0,
      multiple_hands: 0,
      overflow: 0,
      unfinished: 0,
      short: 0,
      incomplete: 0,
      gap: 0,
      reset: 0,
      notSubmitted: 0,
      notShown: 0,
    } satisfies Record<InvalidReason, number>,
    exclusions: {
      notRecorded: 0,
      unreviewed: 0,
      duplicate: 0,
      mismatch: 0,
      truncated: 0,
      incomplete: 0,
      short: 0,
      gap: 0,
      reset: 0,
      invalidAutomatic: 0,
      changedResult: 0,
    } satisfies Record<Exclusion, number>,
  };
}

function flagged(row: Evidence) {
  return row.tracking && Object.values(row.tracking).some(Boolean);
}

// These are descriptive patterns. A changed label alone cannot establish a cause.
function pattern(row: Evidence, id: ModelId) {
  const before = row.labels.get(id)?.[0];
  const after = row.review?.predictions.find((p) => p.modelId === id)?.label;
  if (before === row.gesture && (!after || after === row.gesture)) return;
  if (flagged(row)) return "tracking";
  if (!after || row.invalid.length || row.sameInterval.has(id)) return "ambiguous";
  if (!before) return after === row.gesture ? "recovery" : "ambiguous";
  if (before === row.gesture || after === row.gesture) return "boundarySensitive";
  return before === after ? "persistentWrong" : "ambiguous";
}

function counts(rows: Evidence[], id: ModelId) {
  const total = counters();
  for (const row of rows) {
    const guesses = row.labels.get(id) ?? [];
    const before = guesses[0];
    const correct = before === row.gesture;
    total.attempts++;
    if (correct) total.correct++;
    else if (before) total.wrong++;
    else total.missed++;
    total.extra += Math.max(0, guesses.length - 1);
    if (row.exploratory) total.exploratory++;
    if (flagged(row)) total.tracking.flagged++;
    if (row.tracking) {
      for (const key of ["noFrames", "noHand", "handLoss", "gap", "reset"] as const) {
        if (row.tracking[key]) total.tracking[key]++;
      }
    }
    total.invalidClips += row.invalid.length;
    for (const reason of row.invalid) total.invalidReasons[reason]++;

    if (row.exclusion) {
      total.excluded++;
      total.exclusions[row.exclusion]++;
      continue;
    }
    const reviewed = row.review!.predictions.find((p) => p.modelId === id)!;
    const nowCorrect = reviewed.label === row.gesture;
    total.pairs++;
    if (correct) total.automaticCorrect++;
    if (nowCorrect) total.reviewedCorrect++;
    if (!before) {
      total.pairedMisses++;
      if (nowCorrect) total.recoveredMisses++;
    }
    if (correct === nowCorrect) total.unchanged++;
    else if (nowCorrect) total.improved++;
    else total.worsened++;

    const signal = pattern(row, id);
    if (signal === "boundarySensitive" || signal === "persistentWrong") total[signal]++;
    if (signal === "ambiguous" || signal === "tracking") total.ambiguous++;
  }

  return {
    ...total,
    automaticAccuracy: total.pairs ? total.automaticCorrect / total.pairs : null,
    reviewedAccuracy: total.pairs ? total.reviewedCorrect / total.pairs : null,
  };
}

// Count a sign once per signal, even when all three models share the same failure.
// A tie is inconclusive. Do not rank checkpoints or prescribe a model change.
function nextExperiment(rows: Evidence[], models: ModelId[]) {
  const signals = { tracking: 0, boundaries: 0, classification: 0 };
  for (const row of rows) {
    const observed = new Set(models.map((id) => pattern(row, id)));
    if (observed.has("tracking")) signals.tracking++;
    if (observed.has("boundarySensitive") || observed.has("recovery")) signals.boundaries++;
    if (observed.has("persistentWrong")) signals.classification++;
  }
  const peak = Math.max(...Object.values(signals));
  const options = (["tracking", "boundaries", "classification"] as const).filter(
    (key) => signals[key] === peak,
  );
  const experiment = peak && options.length === 1 ? options[0]! : "collect";
  return { experiment, signals } as const;
}

// The completed prompts are authoritative, including prompts before a late opt-in.
// Only fixed keys, known model/sign IDs and aggregate values enter the download.
export function analyzeSession(
  report: AccuracyReport,
  prompts: readonly CompletedPrompt[],
  attempts: readonly ReviewAttempt[],
  entries: ReadonlyMap<number, ReviewEntry>,
) {
  const ids = report.models.map((m) => m.modelId);
  const numbers = new Set(prompts.map((p) => p.number));
  const controlCount = prompts.filter((p) => p.cue === "idle" || p.cue === "movement").length;
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    !ids.every(isDesktopModel) ||
    numbers.size !== prompts.length ||
    prompts.some(
      (p) => !Number.isSafeInteger(p.number) || p.number < 1 || p.number > prompts.length,
    ) ||
    report.controls !== controlCount ||
    report.attempts !== prompts.length - controlCount ||
    attempts.some((a) => !numbers.has(a.number)) ||
    Array.from(entries.keys()).some((n) => !numbers.has(n))
  )
    throw new Error("analysis.session.invalid");

  const rows = pairedEvidence(prompts, attempts, entries, ids);
  const models = report.models.map((model) => {
    const { modelId, idle, movement } = model;
    const expected = summarize(modelId, prompts);
    if (!exactJson(model, expected)) throw new Error("analysis.totals.mismatch");
    return {
      modelId,
      version: "1",
      idle,
      movement,
      overall: counts(rows, modelId),
      bySign: gestures.map((gesture) => ({
        gesture,
        ...counts(
          rows.filter((row) => row.gesture === gesture),
          modelId,
        ),
      })),
    };
  });

  const { processed, processedFps, dropped, pending } = report.frames;
  const { count, median, p95, max } = report.finalizationToPresentationMs;
  return {
    format: "signlab-paired-analysis/1",
    purpose: "private-development",
    preprocessing: liveDesktopPlan.format,
    complete: report.complete,
    attempts: report.attempts,
    controls: report.controls,
    idleMs: report.idleMs,
    movementMs: report.movementMs,
    durationMs: report.durationMs,
    frames: { processed, processedFps, dropped, pending },
    finalizationToPresentationMs: { count, median, p95, max },
    models,
    recommendation: nextExperiment(rows, ids),
  };
}

export type RecognitionReport = ReturnType<typeof analyzeSession>;
export type AnalysisCounts = RecognitionReport["models"][number]["overall"];
