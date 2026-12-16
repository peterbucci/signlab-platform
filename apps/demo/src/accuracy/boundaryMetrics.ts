import type { ReplayPrediction } from "../inference/replayInference";
import { installedModels, isDesktopModel, type ModelId } from "../modelBundle/comparisonModels";
import { distribution } from "../performance/measurements";
import type { DiagnosticExport } from "./diagnosticImport";
import { gestures, type Cue } from "./guidedTest";

export interface ScoredClip {
  readonly first: number;
  readonly trigger?: number;
  readonly last: number;
  readonly finalized: number;
  readonly waitUs: number;
  readonly predictions: readonly ReplayPrediction[];
}

export interface ScoredAttempt {
  readonly number: number;
  readonly exclusion: string | null;
  readonly clips: readonly ScoredClip[];
}

// Only closed categories may enter aggregate JSON. Never echo a private diagnostic or error.
const reasons = new Set([
  "truncated",
  "noFrames",
  "insufficientHistory",
  "incompleteTimeline",
  "unfinished",
  "overflow",
  "visibility_unknown",
  "prediction_incomplete",
  "input_incomplete",
  "history_unknown",
  "baseline_mismatch",
  "capture_missing",
]);

function indexScores(scores: readonly ScoredAttempt[]) {
  const byNumber = new Map(scores.map((score) => [score.number, score]));
  if (byNumber.size !== scores.length) throw new Error("benchmark.duplicateScore");
  return byNumber;
}

function pairAttempts(
  data: DiagnosticExport,
  baseline: readonly ScoredAttempt[],
  candidate: readonly ScoredAttempt[],
  models: readonly ModelId[],
) {
  const before = indexScores(baseline);
  const after = indexScores(candidate);
  return data.attempts.map((attempt) => {
    const a = before.get(attempt.number);
    const b = after.get(attempt.number);
    const active = attempt.frames.filter((f) => attempt.first <= f.seq && f.seq <= attempt.last);
    let exclusion = a?.exclusion ?? b?.exclusion ?? null;
    if (attempt.truncated) exclusion = "truncated";
    else if (!active.length) exclusion = "noFrames";
    else if (!a || !b) exclusion = "capture_missing";
    else if (!exclusion) {
      for (const clip of [...a.clips, ...b.clips]) {
        if (
          clip.predictions.length !== models.length ||
          !models.every((id) => clip.predictions.some((p) => p.modelId === id))
        )
          exclusion = "prediction_incomplete";
      }
    }
    return {
      attempt,
      active,
      exclusion,
      baseline: a?.clips ?? [],
      candidate: b?.clips ?? [],
    };
  });
}

type Pair = ReturnType<typeof pairAttempts>[number];

function coverage(rows: Pair[], total: number) {
  const exclusions: Record<string, number> = {};
  if (total > rows.length) exclusions.capture_missing = total - rows.length;
  const matched = rows.filter((row) => row.exclusion === null);
  for (const { exclusion } of rows) {
    if (exclusion === null) continue;
    const reason = reasons.has(exclusion) ? exclusion : "unknown";
    exclusions[reason] = (exclusions[reason] ?? 0) + 1;
  }
  return {
    matched,
    counts: { total, matched: matched.length, excluded: total - matched.length, exclusions },
  };
}

function start(clip: ScoredClip) {
  return clip.trigger ?? clip.first;
}

// Count an interval once if it intersects at least two on the other timeline.
// Both timelines are emitted in order, with no simultaneous active intervals.
// Ignore pre-roll and allow overlaps to cross prompt edges. These are proxies,
// not human annotations of how many signs the participant actually performed.
function overlaps(clips: ScoredClip[], other: ScoredClip[]) {
  let next = 0;
  const found = new Set<ScoredClip>();
  for (const clip of clips) {
    while (next < other.length && other[next]!.last < start(clip)) next++;
    if (next + 1 < other.length && start(other[next + 1]!) <= clip.last) found.add(clip);
  }
  return found;
}

function results() {
  return { correct: 0, wrong: 0, missed: 0, extra: 0 };
}

function record(
  target: ReturnType<typeof results>,
  clips: readonly ScoredClip[],
  cue: Cue,
  id: ModelId,
) {
  const first = clips[0]?.predictions.find((p) => p.modelId === id);
  const correct = first?.label === cue;
  if (!first) target.missed++;
  else if (correct) target.correct++;
  else target.wrong++;
  target.extra += Math.max(0, clips.length - 1);
  return correct;
}

function signs(
  rows: Pair[],
  total: number,
  id: ModelId,
  split: Set<ScoredClip>,
  merged: Set<ScoredClip>,
) {
  const { matched, counts } = coverage(rows, total);
  const captured = { ...results(), unknown: total };
  for (const { attempt } of rows) {
    const original = attempt.outcomes.find((o) => o.modelId === id);
    if (!original) continue;
    captured.unknown--;
    if (!original.label) captured.missed++;
    else if (original.label === attempt.cue) captured.correct++;
    else captured.wrong++;
    captured.extra += original.extra;
  }

  const baseline = results();
  const candidate = results();
  let gains = 0,
    regressions = 0,
    splits = 0,
    merges = 0;
  for (const pair of matched) {
    const before = record(baseline, pair.baseline, pair.attempt.cue, id);
    const after = record(candidate, pair.candidate, pair.attempt.cue, id);
    if (before && !after) regressions++;
    if (!before && after) gains++;
    splits += pair.baseline.filter((c) => split.has(c)).length;
    merges += pair.candidate.filter((c) => merged.has(c)).length;
  }
  return { ...counts, captured, baseline, candidate, gains, regressions, splits, merges };
}

// Diagnostics have source timestamps, not wall-clock cue boundaries. Measure
// only first-to-last observed prompt time. Never assume four seconds or divide
// the full activation count by a partial exposure when one duration is unknown.
function control(rows: Pair[], total: number, maximumGapUs: number, id: ModelId) {
  const { matched, counts } = coverage(rows, total);
  const captured = { falseActivations: 0, unknown: total };
  for (const { attempt } of rows) {
    const original = attempt.outcomes.find((o) => o.modelId === id);
    if (!original) continue;
    captured.unknown--;
    captured.falseActivations += original.falseActivations;
  }
  let exposureUs = 0;
  for (const { active } of matched) {
    if (
      active.length < 2 ||
      active.some((f, i) => f.reset || (i > 0 && (f.gapUs ?? Infinity) > maximumGapUs))
    ) {
      exposureUs = 0;
      break;
    }
    exposureUs += active.at(-1)!.timeUs - active[0]!.timeUs;
  }
  const seconds = exposureUs > 0 ? exposureUs / 1e6 : null;
  function rate(side: "baseline" | "candidate") {
    const falseActivations = matched.reduce((sum, row) => sum + row[side].length, 0);
    return { falseActivations, perMinute: seconds ? (60 * falseActivations) / seconds : null };
  }
  return { ...counts, captured, seconds, baseline: rate("baseline"), candidate: rate("candidate") };
}

// Camera callback IDs in active prompts are disjoint. Context may be repeated
// and gaps between prompts may include review time, so count neither of those.
function frameCoverage(rows: Pair[], total: number) {
  let callbacks = 0,
    processed = 0,
    noHand = 0,
    resets = 0,
    excludedPrompts = total;
  for (const { attempt, active } of rows) {
    if (attempt.truncated || attempt.last < attempt.first) continue;
    excludedPrompts--;
    callbacks += attempt.last - attempt.first + 1;
    processed += active.length;
    noHand += active.filter((f) => !f.xyz && !f.reset).length;
    resets += active.filter((f) => f.reset).length;
  }
  return {
    excludedPrompts,
    callbacks,
    processed,
    skipped: callbacks - processed,
    lossPercent: callbacks ? (100 * (callbacks - processed)) / callbacks : null,
    sourceLossPercent: null,
    noHand,
    resets,
  };
}

export function boundaryMetrics(
  data: DiagnosticExport,
  baseline: readonly ScoredAttempt[],
  candidate: readonly ScoredAttempt[],
  models: readonly ModelId[] = installedModels,
) {
  if (!models.length || new Set(models).size !== models.length || !models.every(isDesktopModel))
    throw new Error("benchmark.models.invalid");
  const pairs = pairAttempts(data, baseline, candidate, models);
  const total = (cue: Cue) =>
    data.session?.[cue] ?? pairs.filter((p) => p.attempt.cue === cue).length;
  const signCount = gestures.reduce((sum, cue) => sum + total(cue), 0);
  const signRows = pairs.filter((p) => p.attempt.cue !== "idle" && p.attempt.cue !== "movement");
  const controls = (cue: "idle" | "movement", modelId: ModelId) =>
    control(
      pairs.filter((p) => p.attempt.cue === cue),
      total(cue),
      data.maximumGapUs,
      modelId,
    );
  const matched = pairs.filter((p) => p.exclusion === null);
  const timeline = (side: "baseline" | "candidate") =>
    matched.flatMap((p) => p[side]).sort((a, b) => start(a) - start(b));
  const before = timeline("baseline");
  const after = timeline("candidate");
  const split = overlaps(before, after);
  const merged = overlaps(after, before);
  return {
    sessionCountsAvailable: !!data.session,
    frameCoverage: frameCoverage(pairs, signCount + total("idle") + total("movement")),
    simulatedWaitMs: distribution(after.map((clip) => clip.waitUs / 1000)),
    baselineWaitMs: distribution(before.map((clip) => clip.waitUs / 1000)),
    browserLatencyMs: null,
    models: models.map((modelId) => ({
      modelId,
      overall: signs(signRows, signCount, modelId, split, merged),
      bySign: gestures.map((gesture) => ({
        gesture,
        ...signs(
          signRows.filter((p) => p.attempt.cue === gesture),
          total(gesture),
          modelId,
          split,
          merged,
        ),
      })),
      idle: controls("idle", modelId),
      movement: controls("movement", modelId),
    })),
  };
}
