import type { CandidateEventState } from "../inference/candidateEvents";
import type { DesktopTrace } from "../inference/desktopEvents";
import type { ModelId } from "../modelBundle/comparisonModels";
import type { Cue, Gesture } from "./guidedTest";

export interface ReviewFrame {
  readonly seq: number;
  readonly timeUs: number;
  readonly gapUs: number | null;
  readonly xyz: Float32Array | null;
  readonly motion: number | null;
  readonly state: CandidateEventState;
  readonly retained: boolean;
  readonly cooldown: boolean;
  readonly reset?: boolean;
  readonly discarded?: boolean;
  // Held only in the review window, on the first retained sample of a rejected segment.
  readonly discardReason?: DesktopTrace["reason"] | "unfinished";
  readonly markers: readonly string[];
}

export interface ReviewPrediction {
  readonly modelId: ModelId;
  readonly label: Gesture | null;
  readonly score: number | null;
  readonly reason: string;
}

export interface ReviewClip {
  readonly first: number;
  readonly last: number;
  readonly finalized: number;
  readonly count: number;
  readonly status: "presented" | "unpresented" | "not submitted";
  readonly inPrompt: boolean;
  readonly predictions: readonly ReviewPrediction[];
}

export interface ReviewAttempt {
  // The original prompt number can differ from its position in a late opt-in review.
  readonly number: number;
  readonly cue: Cue;
  readonly first: number;
  readonly last: number;
  readonly frames: readonly ReviewFrame[];
  readonly clips: readonly ReviewClip[];
  readonly issues: readonly string[];
  readonly truncated: boolean;
}

export function visibleGuesses({ clips }: Pick<ReviewAttempt, "clips">) {
  return clips
    .filter((clip) => clip.inPrompt && clip.status === "presented")
    .flatMap((clip) => clip.predictions.filter((p) => p.label));
}

// Findings describe observable events. A hand can leave the image intentionally, and
// neither a missing track nor a changed label proves why the signer got a particular result.
export function findings({ frames, clips, first, last, cue }: Omit<ReviewAttempt, "issues">) {
  const active = frames.filter((f) => first <= f.seq && f.seq <= last);
  const scored = clips.filter((clip) => clip.inPrompt);
  const shown = scored.filter((clip) => clip.status === "presented");
  const guesses = visibleGuesses({ clips });
  const firstGuesses = new Map<ModelId, Gesture>();
  for (const { modelId, label } of guesses) {
    if (label && !firstGuesses.has(modelId)) firstGuesses.set(modelId, label);
  }
  const notes: string[] = [];
  const control = cue === "idle" || cue === "movement";
  const visible = active.filter((f) => f.xyz !== null).length;
  if (!active.length) notes.push("No processed frames in this prompt.");
  else if (!visible) notes.push("No hand tracked during this prompt.");
  else if (visible < active.length)
    notes.push(`Hand not tracked on ${active.length - visible} of ${active.length} frames.`);
  if (active.some((f) => f.reset)) notes.push("Tracking reset during the prompt.");
  if (frames.some((f) => f.seq >= first && f.discarded))
    notes.push("The detector discarded a segment. Check the timeline for the reason.");
  if (clips.some((c) => !c.inPrompt))
    notes.push("A clip started outside the prompt and was excluded from its score.");
  if (scored.some((c) => c.status === "not submitted"))
    notes.push("A clip finalized but was not submitted for classification.");
  if (scored.some((c) => c.status === "unpresented"))
    notes.push("A submitted clip had no visible result.");
  if (control && guesses.length) notes.push("False activation during a no-sign check.");
  if (!control && guesses.length > firstGuesses.size)
    notes.push("Extra prediction after the first guess.");
  if (!control && [...firstGuesses.values()].some((label) => label !== cue))
    notes.push("At least one model predicted the wrong sign on the first guess.");
  if (shown.some((c) => c.predictions.some((p) => !p.label)))
    notes.push("At least one model returned no sign label.");
  if (!control && !guesses.length) {
    const end = frames.at(-1);
    if (end && ["recording", "finalizing"].includes(end.state))
      notes.push("A gesture was still unfinished at the end of the review window.");
    if (!notes.length) notes.push("No visible prediction. The cause is unknown.");
  }
  return notes;
}
