import type { ModelId } from "../modelBundle/comparisonModels";
import { distribution } from "../performance/measurements";
import type { ReviewAttempt } from "../accuracy/attemptReview";
import { saveReview, type ReviewEntry, type ScoredReview } from "../accuracy/boundaryReview";
import {
  summarize,
  type AccuracyReport,
  type CompletedPrompt,
  type Cue,
  type Gesture,
} from "../accuracy/guidedTest";
import { reviewIdentity } from "../accuracy/reviewIdentity";

export const models = ["desktop-dense", "desktop-tcn", "desktop-lstm"] as const;

export function review(attempt: ReviewAttempt, label: Gesture, blinded: boolean): ScoredReview {
  return {
    identity: reviewIdentity(attempt, models),
    bounds: blinded ? { start: 0, end: 10 } : { start: 1, end: 11 },
    count: 11,
    blinded,
    predictions: models.map((modelId) => ({
      modelId,
      // Only TCN recovers the wrong label on "yes".
      label: modelId === "desktop-tcn" && attempt.cue === "yes" ? "yes" : label,
      score: 0.83,
      inferenceMs: 2,
    })),
  };
}

export function pairedSession() {
  const attempts: ReviewAttempt[] = [];
  const entries = new Map<number, ReviewEntry>();
  const prompts: CompletedPrompt[] = [];

  function prompt(cue: Cue, guesses: Gesture[], blind?: Gesture, edit?: Gesture) {
    const number = prompts.length + 1;
    const first = 100 * number;
    const length = number === 7 ? 9 : 24;
    const last = first + length - 1;
    const prompt = { number, first, last, cue };
    const labels = new Map<ModelId, Gesture[]>(models.map((id) => [id, guesses]));
    prompts.push({ ...prompt, labels });
    if (number === 1) return; // Opted into recording after the first prompt.
    const attempt: ReviewAttempt = {
      ...prompt,
      truncated: false,
      issues: ["private-note"],
      frames: Array.from({ length }, (_, i) => ({
        seq: first + i,
        timeUs: (first + i) * 33000,
        gapUs: 33000,
        xyz: new Float32Array(63).fill(0.125),
        motion: 0.01,
        retained: guesses.length > Math.floor(i / 12) && i % 12 >= 1 && i % 12 <= 10,
        state: "recording",
        cooldown: false,
        markers: ["private-marker"],
      })),
      clips: guesses.map((label, i) => ({
        first: first + 12 * i + 1,
        last: first + 12 * i + 10,
        count: 10,
        finalized: first + 12 * i + 11,
        inPrompt: true,
        status: "presented",
        predictions: models.map((modelId) => ({
          modelId,
          label,
          score: 0.79,
          reason: "accepted_target",
        })),
      })),
    };
    attempts.push(attempt);
    if (blind) entries.set(number, saveReview(undefined, review(attempt, blind, true)));
    if (edit) entries.set(number, saveReview(entries.get(number), review(attempt, edit, false)));
  }

  prompt("please", ["no"]);
  prompt("hello", [], "hello", "yes"); // Blind recovery, then a wrong exploratory edit.
  prompt("no", ["no"], "yes"); // Regression.
  prompt("yes", ["no"], "no"); // Persistent error for two models.
  prompt("thank_you", ["thank_you", "hello"], "thank_you");
  prompt("idle", ["yes", "no"]);
  prompt("hello", []); // Only nine tracked observations.
  prompt("no", ["no"]);
  prompt("yes", ["no"]);
  prompt("thank_you", []);
  prompt("please", ["please"], undefined, "no"); // Exploratory only.
  prompt("movement", ["no"]);
  const report: AccuracyReport = {
    format: "signlab-guided-accuracy/1",
    complete: false,
    attempts: 10,
    controls: 2,
    idleMs: 4010,
    movementMs: 4020,
    durationMs: 72030,
    models: models.map((id) => summarize(id, prompts)),
    frames: { processed: 2145, processedFps: 29.8, dropped: 3, pending: 1 },
    finalizationToPresentationMs: distribution([15, 24, 36]),
  };
  return { report, prompts, attempts, entries };
}
