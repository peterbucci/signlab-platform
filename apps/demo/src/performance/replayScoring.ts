import type { CandidateLabel } from "../inference/candidateDecision";

type Prompt = Exclude<CandidateLabel, "other">;
type Label = CandidateLabel | "inactive";
interface Interval {
  readonly startUs: number;
  readonly endUs: number;
}
type Annotation = Interval & { readonly label: Label };
export interface ReplaySession {
  readonly sourceStartUs: number;
  readonly durationUs: number;
  /** Historical synthetic sessions and archived trials use 20 Hz. */
  readonly sourceFrameRate?: 20 | 30;
  readonly intervals: readonly Annotation[];
}
export interface ReplayDecision extends Interval {
  readonly id: number;
  readonly label: Label | "abstain";
  readonly presentedUs?: number;
}
export interface ReplayTrial {
  /** Original media PTS relative to file start, before simulated processing losses. */
  readonly sourceTimesUs: readonly number[];
  readonly decisions: readonly ReplayDecision[];
}

export const REPLAY_SCORER = "signlab-browser-replay/1";
// The synthetic 101 ms boundary case shifts exactly one 20 FPS sample by 1 ms.
const CADENCE_TOLERANCE_US = 1_000;
const MIN_IOU_PPM = 200_000;
const PROMPTS: readonly Prompt[] = ["hello", "no", "please", "thank_you", "yes"];

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("replay.invalid_input");
}
function time(us: number) {
  return Number.isSafeInteger(us) && us >= 0;
}
function span(interval: Interval) {
  return interval.endUs - interval.startUs;
}
function valid(interval: Interval, duration: number) {
  return (
    time(interval.startUs) &&
    time(interval.endUs) &&
    span(interval) > 0 &&
    interval.endUs <= duration
  );
}
function target(label: string): label is Prompt {
  return PROMPTS.some((prompt) => prompt === label);
}

function annotations(session: ReplaySession) {
  const { sourceStartUs, durationUs } = session;
  check(
    time(sourceStartUs) && time(durationUs) && durationUs > 0 && time(sourceStartUs + durationUs),
  );
  const signs: (Interval & { label: Prompt })[] = [];
  const negatives: (Interval & { label: "inactive" | "other" })[] = [];
  let previousEnd = 0;
  for (const { startUs, endUs, label } of session.intervals) {
    check(time(startUs) && time(endUs));
    const interval = { startUs: startUs - sourceStartUs, endUs: endUs - sourceStartUs };
    check(valid(interval, durationUs) && interval.startUs >= previousEnd);
    previousEnd = interval.endUs;
    if (target(label)) signs.push({ ...interval, label });
    else {
      check(label === "inactive" || label === "other");
      negatives.push({ ...interval, label });
    }
  }
  return { signs, negatives };
}

// The clock must come from the source itself. A looped capture clock may keep increasing.
function validate(trial: ReplayTrial, durationUs: number, frameRate: number) {
  const frameUs = Math.ceil(1_000_000 / frameRate);
  const expected = Math.round((durationUs * frameRate) / 1_000_000);
  check(Math.round((expected * 1_000_000) / frameRate) === durationUs);
  const { sourceTimesUs: times } = trial;
  let previous = -1,
    gaps = 0;
  for (const at of times) {
    check(time(at) && at > previous && at < durationUs);
    if (previous >= 0 && at - previous > frameUs + CADENCE_TOLERANCE_US) gaps++;
    previous = at;
  }
  const missingStart = times[0] !== 0;
  const missingEnd = previous < 0 || durationUs - previous > frameUs;
  const ids = new Set<number>();
  for (const row of trial.decisions) {
    check(valid(row, durationUs) && time(row.id) && !ids.has(row.id));
    check(target(row.label) || ["inactive", "other", "abstain"].includes(row.label));
    // The last observed frame may still be on screen when the result is painted.
    // Its exclusive end is the *next* sample boundary.
    check(
      row.presentedUs === undefined ||
        (time(row.presentedUs) && row.presentedUs >= Math.max(row.startUs, row.endUs - frameUs)),
    );
    ids.add(row.id);
  }
  return {
    missingStart,
    missingEnd,
    gaps,
    complete: !missingStart && !missingEnd && !gaps && times.length === expected,
  };
}

function iou(a: Interval, b: Interval) {
  const overlap = Math.min(a.endUs, b.endUs) - Math.max(a.startUs, b.startUs);
  const union = Math.max(a.endUs, b.endUs) - Math.min(a.startUs, b.startUs);
  return overlap <= 0 ? 0 : Math.floor((overlap * 1_000_000) / union);
}

function accepted(trial: ReplayTrial) {
  return trial.decisions
    .filter((d): d is ReplayDecision & { label: Prompt } => target(d.label))
    .sort((a, b) => a.startUs - b.startUs || a.id - b.id);
}

// Search only the overlap. A stale decision from an unseen part of a recording cannot match.
function observed(times: readonly number[], a: Interval, b: Interval) {
  const start = Math.max(a.startUs, b.startUs);
  let left = 0,
    right = times.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (times[mid]! < start) left = mid + 1;
    else right = mid;
  }
  return left < times.length && times[left]! < Math.min(a.endUs, b.endUs);
}

function counters() {
  return {
    truths: 0,
    correct: 0,
    wrongLabel: 0,
    misses: 0,
    duplicates: 0,
    unobserved: 0,
    maxStartDriftUs: null as number | null,
    maxEndDriftUs: null as number | null,
    aligned: 0,
  };
}
function ratio(n: number, d: number) {
  return d === 0 ? null : n / d;
}

// Chronological, greedy maximum temporal IoU as in continuous_replay.py.
// Iterating the sorted unused set makes equal IoU prefer earlier start then lower id.
function match(
  signs: readonly (Interval & { label: Prompt })[],
  trial: ReplayTrial,
  frameUs: number,
) {
  const unused = new Set(accepted(trial));
  const classes = new Map(PROMPTS.map((prompt) => [prompt, counters()]));
  const totals = counters();
  const latency: number[] = [];
  for (const sign of signs) {
    let best: ReturnType<typeof accepted>[number] | undefined;
    let score = MIN_IOU_PPM - 1;
    for (const prediction of unused) {
      const overlap = iou(sign, prediction);
      if (overlap > score && observed(trial.sourceTimesUs, sign, prediction)) {
        best = prediction;
        score = overlap;
      }
    }
    for (const row of [classes.get(sign.label)!, totals]) {
      row.truths++;
      if (!best) {
        row.misses++;
        if (!observed(trial.sourceTimesUs, sign, sign)) row.unobserved++;
        continue;
      }
      const start = Math.abs(best.startUs - sign.startUs),
        end = Math.abs(best.endUs - sign.endUs);
      row.maxStartDriftUs = Math.max(start, row.maxStartDriftUs ?? 0);
      row.maxEndDriftUs = Math.max(end, row.maxEndDriftUs ?? 0);
      if (best.label !== sign.label) row.wrongLabel++;
      else {
        row.correct++;
        if (Math.max(start, end) <= frameUs) row.aligned++;
      }
    }
    if (best) {
      unused.delete(best);
      if (best.presentedUs !== undefined) latency.push(best.presentedUs - sign.endUs);
    }
  }
  const falseTargets: ReplayDecision[] = [];
  for (const extra of unused) {
    const duplicate = signs.find(
      (sign) => iou(sign, extra) >= MIN_IOU_PPM && observed(trial.sourceTimesUs, sign, extra),
    );
    if (duplicate) {
      totals.duplicates++;
      classes.get(duplicate.label)!.duplicates++;
    } else falseTargets.push(extra);
  }
  const perPrompt = Array.from(classes, ([label, row]) => ({
    label,
    ...row,
    recall: ratio(row.correct, row.truths),
  }));
  return { totals, perPrompt, falseTargets, latency };
}

/** Derive public aggregate fields only. Never return identities, source times or event traces. */
export function scoreReplay(session: ReplaySession, trial: ReplayTrial, reference?: ReplayTrial) {
  const { sourceFrameRate = 20 } = session;
  check(sourceFrameRate === 20 || sourceFrameRate === 30);
  const frameUs = Math.ceil(1_000_000 / sourceFrameRate);
  const { signs, negatives } = annotations(session);
  const coverage = validate(trial, session.durationUs, sourceFrameRate);
  const { totals, perPrompt, falseTargets, latency } = match(signs, trial, frameUs);
  const negativeUs = negatives.reduce((total, row) => total + span(row), 0);
  const falseOnNegative = { inactive: 0, other: 0 };
  for (const decision of falseTargets) {
    const midpoint = decision.startUs + span(decision) / 2;
    const negative = negatives.find((row) => row.startUs <= midpoint && midpoint < row.endUs);
    if (negative) falseOnNegative[negative.label]++;
  }
  const kinds = { inactive: 0, other: 0, abstain: 0 };
  for (const { label } of trial.decisions) if (!target(label)) kinds[label]++;
  latency.sort((a, b) => a - b);
  function compare(baseline: ReplayTrial) {
    check(validate(baseline, session.durationUs, sourceFrameRate).complete);
    const paired = match(accepted(baseline), trial, frameUs);
    return {
      ...paired.totals,
      perPrompt: paired.perPrompt,
      agreement: ratio(paired.totals.aligned, paired.totals.truths),
      extraTargets: paired.falseTargets.length,
    };
  }
  return {
    format: REPLAY_SCORER,
    sourceFrameRate,
    coverage,
    ...totals,
    perPrompt,
    kinds,
    falseActivations: falseTargets.length,
    negativeUs,
    falseOnNegative,
    falsePerNegativeHour: coverage.complete
      ? ratio((falseOnNegative.inactive + falseOnNegative.other) * 3_600_000_000, negativeUs)
      : null,
    presentation: {
      count: latency.length,
      p95SignedUs: latency[Math.ceil(latency.length * 0.95) - 1] ?? null,
    },
    paired: reference ? compare(reference) : null,
  };
}
