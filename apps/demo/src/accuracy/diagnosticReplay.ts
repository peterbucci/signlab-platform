import type { ReplayInference, ReplayPrediction } from "../inference/replayInference";
import type { ModelId } from "../modelBundle/comparisonModels";
import { distribution } from "../performance/measurements";
import { clipExclusion, type DiagnosticAttempt, type DiagnosticExport } from "./diagnosticImport";
import { gestures, summarize, type Cue, type Gesture } from "./guidedTest";

export const scoreTolerance = 1e-5;

interface ClipResult {
  first: number;
  last: number;
  exclusion: string | null;
  predictions: (ReplayPrediction & {
    saved: { label: Gesture | null; score: number | null } | undefined;
    reproduced: boolean | null;
  })[];
}

interface AttemptResult {
  number: number;
  cue: Cue;
  truncated: boolean;
  captured: DiagnosticAttempt["outcomes"];
  clips: ClipResult[];
  excluded: boolean;
  labels: Map<ModelId, Gesture[]>;
}

async function replayAttempt(
  { number, cue, truncated, outcomes, frames, clips }: DiagnosticAttempt,
  plan: DiagnosticExport["preprocessing"],
  inference: ReplayInference,
  models: readonly ModelId[],
  signal: AbortSignal,
): Promise<AttemptResult> {
  const observations = new Map(frames.map((frame) => [frame.seq, frame]));
  const results: ClipResult[] = [];
  const labels = new Map<ModelId, Gesture[]>();
  const control = cue === "idle" || cue === "movement";
  let excluded = false;
  let seen = false;
  for (const clip of clips) {
    const { first, last, inPrompt, status } = clip;
    const exclusion = clipExclusion(clip);
    const visible = inPrompt && status === "presented";
    // A later prediction must never take the place of a missing first input.
    if (visible && !seen) excluded = !!exclusion;
    if (visible) seen = true;
    const result: ClipResult = {
      first,
      last,
      exclusion: exclusion ?? (visible ? null : "Result was not presented"),
      predictions: [],
    };
    results.push(result);
    if (exclusion || !clip.inputSeq) continue;

    signal.throwIfAborted();
    // Validation has checked each ID against the retained observations in this exact clip.
    const input = clip.inputSeq.map((id) => observations.get(id)!);
    const predictions = await inference.predict(input, plan);
    signal.throwIfAborted();
    if (predictions.length !== models.length) throw new Error("replay.incomplete");
    for (const modelId of models) {
      const prediction = predictions.find((p) => p.modelId === modelId);
      if (!prediction) throw new Error("replay.incomplete");
      const saved = clip.predictions.find((p) => p.modelId === modelId);
      const reproduced =
        saved?.score == null
          ? null
          : saved.label === prediction.label &&
            Math.abs(saved.score - prediction.score) <= scoreTolerance;
      result.predictions.push({ ...prediction, saved, reproduced });
      // Every visible target counts during a control, even after an incomplete clip.
      if (visible && (control || !excluded)) {
        const guesses = labels.get(modelId) ?? [];
        guesses.push(prediction.label);
        labels.set(modelId, guesses);
      }
    }
  }
  return { number, cue, truncated, captured: outcomes, clips: results, excluded, labels };
}

function compare(attempts: AttemptResult[], baseline: ModelId, candidate: ModelId) {
  const improvements: number[] = [];
  const regressions: number[] = [];
  let matched = 0;
  for (const { number, cue, labels, excluded } of attempts) {
    if (excluded || cue === "idle" || cue === "movement") continue;
    const before = labels.get(baseline)?.[0] === cue;
    const after = labels.get(candidate)?.[0] === cue;
    matched++;
    if (before && !after) regressions.push(number);
    if (!before && after) improvements.push(number);
  }
  return { baseline, candidate, matched, improvements, regressions };
}

function summary(attempts: AttemptResult[], modelId: ModelId) {
  const predictions = attempts.flatMap((a) =>
    a.clips.flatMap((c) => c.predictions.filter((p) => p.modelId === modelId)),
  );
  const captured = attempts.flatMap((a) => a.captured.filter((p) => p.modelId === modelId));
  const activations = (cue: Cue) =>
    attempts
      .filter((a) => a.cue === cue)
      .reduce(
        (sum, a) => sum + (a.captured.find((p) => p.modelId === modelId)?.falseActivations ?? 0),
        0,
      );
  return {
    ...summarize(
      modelId,
      attempts.filter((a) => !a.excluded || a.cue === "idle" || a.cue === "movement"),
    ),
    timing: distribution(predictions.map((p) => p.inferenceMs)),
    compared: predictions.filter((p) => p.reproduced !== null).length,
    reproduced: predictions.filter((p) => p.reproduced).length,
    captured: captured.length
      ? {
          correct: captured.filter((p) => p.outcome === "correct").length,
          missed: captured.filter((p) => p.outcome === "missed").length,
          extra: captured.reduce((n, p) => n + p.extra, 0),
          idle: activations("idle"),
          movement: activations("movement"),
        }
      : null,
  };
}

export async function replayDiagnostics(
  data: DiagnosticExport,
  inference: ReplayInference,
  models: readonly ModelId[],
  signal: AbortSignal,
) {
  const attempts: AttemptResult[] = [];
  let incomplete = 0;
  for (const attempt of data.attempts) {
    signal.throwIfAborted();
    incomplete += attempt.clips.filter((c) => c.inPrompt && c.inputComplete === false).length;
    attempts.push(await replayAttempt(attempt, data.preprocessing, inference, models, signal));
  }
  const count = (cue: Cue) => attempts.filter((a) => a.cue === cue).length;
  const total = (cue: Cue) => data.session?.[cue] ?? count(cue);
  const signs = gestures.reduce((n, cue) => n + total(cue), 0);
  const idle = total("idle");
  const movement = total("movement");
  return {
    attempts,
    signs,
    incomplete,
    idle,
    movement,
    session: !!data.session,
    missing: signs + idle + movement - attempts.length,
    models: models.map((id) => summary(attempts, id)),
    pairs: models.flatMap((id, i) =>
      models.slice(i + 1).map((peer) => compare(attempts, id, peer)),
    ),
    bySign: gestures.map((cue) => ({ cue, total: total(cue) })),
    unavailable: data.models.filter((m) => !models.includes(m.modelId)).map((m) => m.modelId),
  };
}

export type ReplayReport = Awaited<ReturnType<typeof replayDiagnostics>>;
