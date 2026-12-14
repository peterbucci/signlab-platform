import detection from "../../resources/desktop-detection-v1.json";
import preprocessing from "../../resources/desktop-pos-vel-30-v1.json";
import quality from "../../resources/landmark-quality-policy-1.default.json";
import { modelNames, type ModelId } from "../modelBundle/comparisonModels";
import { visibleGuesses, type ReviewAttempt, type ReviewFrame } from "./attemptReview";
import type { Cue, Gesture } from "./guidedTest";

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

function exportAttempt(attempt: ReviewAttempt, number: number, models: readonly ModelId[]) {
  const { cue, first, last, frames, clips, issues, truncated } = attempt;
  const control = cue === "idle" || cue === "movement";
  const guesses = visibleGuesses(attempt);
  return {
    number,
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
    outcomes: models.map((modelId) => {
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
    }),
    issues,
    truncated,
  };
}

// Build this private file only on request, separately from the aggregate score report.
export function diagnosticExport(
  attempts: readonly ReviewAttempt[],
  models: readonly ModelId[],
  selected?: number,
) {
  return {
    format: "signlab-guided-diagnostics/1",
    coordinates: "21 unmirrored image landmarks in XYZ order, wrist-relative depth",
    detection,
    maximumGapUs: quality.timestamp_discontinuity_absolute_us,
    preprocessing,
    models: models.map((modelId) => ({ modelId, name: modelNames[modelId] })),
    attempts: attempts.flatMap((attempt, index) =>
      selected === undefined || selected === index
        ? [exportAttempt(attempt, index + 1, models)]
        : [],
    ),
  };
}
