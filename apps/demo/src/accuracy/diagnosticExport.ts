import catalog from "../../resources/comparison-models-v1.json";
import detection from "../../resources/desktop-detection-v1.json";
import quality from "../../resources/landmark-quality-policy-1.default.json";
import { liveDesktopPlan } from "../inference/desktopPreprocessing";
import { modelNames, type ModelId } from "../modelBundle/comparisonModels";
import {
  visibleGuesses,
  type ReviewAttempt,
  type ReviewClip,
  type ReviewFrame,
} from "./attemptReview";
import type { AccuracyReport, Cue, Gesture } from "./guidedTest";

function outcome(cue: Cue, label: Gesture | null) {
  if (cue === "idle" || cue === "movement") return label ? "false activation" : "quiet";
  if (!label) return "missed";
  return label === cue ? "correct" : "wrong";
}

function exportFrame(frame: ReviewFrame) {
  return {
    seq: frame.seq,
    timeUs: frame.timeUs,
    gapUs: frame.gapUs,
    xyz: frame.xyz ? Array.from(frame.xyz) : null,
    motion: frame.motion,
    state: frame.state,
    retained: frame.retained,
    cooldown: frame.cooldown,
    reset: !!frame.reset,
    discarded: !!frame.discarded,
    markers: frame.markers,
  };
}

export function diagnosticOutcomes(
  cue: Cue,
  clips: readonly ReviewClip[],
  models: readonly ModelId[],
) {
  const control = cue === "idle" || cue === "movement";
  const guesses = visibleGuesses({ clips });
  return models.map((modelId) => {
    const shown = guesses.filter((prediction) => prediction.modelId === modelId);
    const label = shown[0]?.label ?? null;
    return {
      modelId,
      label,
      score: shown[0]?.score ?? null,
      outcome: outcome(cue, label),
      extra: control ? 0 : Math.max(0, shown.length - 1),
      falseActivations: control ? shown.length : 0,
    };
  });
}

function exportAttempt(attempt: ReviewAttempt, models: readonly ModelId[]) {
  const { cue, first, last, frames, clips, issues, truncated } = attempt;
  return {
    number: attempt.number,
    cue,
    first,
    last,
    frames: frames.map(exportFrame),
    clips: clips.map((clip) => {
      // All desktop models share one preprocessing pass. Source sequence IDs can
      // skip lost hands and dropped camera frames, even inside a valid clip.
      const inputSeq =
        clip.status === "not submitted"
          ? null
          : frames
              .filter((f) => f.retained && f.xyz && clip.first <= f.seq && f.seq <= clip.last)
              .map((f) => f.seq);
      return {
        first: clip.first,
        last: clip.last,
        finalized: clip.finalized,
        inPrompt: clip.inPrompt,
        count: clip.count,
        status: clip.status,
        inputSeq,
        inputComplete: inputSeq && inputSeq.length === clip.count,
        predictions: clip.predictions.map(({ modelId, label, score, reason }) => ({
          modelId,
          label,
          score,
          reason,
        })),
      };
    }),
    outcomes: diagnosticOutcomes(cue, clips, models),
    issues,
    truncated,
  };
}

// A session can start recording partway through a test. Include aggregate denominators
// without adding any unrecorded attempts or disclosing them in single-attempt files.
function sessionCounts(report: AccuracyReport): Record<Cue, number> {
  // planTest alternates control prompts, starting with idle.
  const counts = {
    idle: Math.ceil(report.controls / 2),
    movement: Math.floor(report.controls / 2),
    hello: 0,
    no: 0,
    please: 0,
    thank_you: 0,
    yes: 0,
  };
  for (const row of report.models[0]!.bySign) counts[row.gesture] = row.attempts;
  return counts;
}

// Build this private file only on request, separately from the aggregate score report.
export function diagnosticExport(
  attempts: readonly ReviewAttempt[],
  models: readonly ModelId[],
  selected?: number,
  report?: AccuracyReport,
) {
  return {
    format: "signlab-guided-diagnostics/2",
    ...(report && selected === undefined ? { session: sessionCounts(report) } : {}),
    coordinates: "21 unmirrored image landmarks in XYZ order, wrist-relative depth",
    detection,
    maximumGapUs: quality.timestamp_discontinuity_absolute_us,
    preprocessing: liveDesktopPlan,
    models: models.map((modelId) => ({
      modelId,
      name: modelNames[modelId],
      sha256: catalog[modelId].sha256,
    })),
    attempts: attempts.flatMap((attempt, index) =>
      selected === undefined || selected === index ? [exportAttempt(attempt, models)] : [],
    ),
  };
}
