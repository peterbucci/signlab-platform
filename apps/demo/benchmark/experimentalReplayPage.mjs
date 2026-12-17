// Disposable browser entry. The worker receives only the raw observations, never
// the prompt, saved prediction or reference probabilities.
import { scoreTolerance } from "../src/accuracy/diagnosticReplay";
import { summarize } from "../src/accuracy/guidedTest";
import { DESKTOP_LABELS, scoreDesktop } from "../src/inference/candidateDecision";
import { liveDesktopPlan } from "../src/inference/desktopPreprocessing";
import { prepareReplayWorker } from "../src/inference/replayInference";
import { distribution } from "../src/performance/measurements";

const primary = "desktop-dense";
const candidate = "dense-459-42-v2";
const browserLabel = (name) => (name === "thank you" ? "thank_you" : name);

function maxError(a, b) {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i])));
}

function compare(result, clip, reference, maximum) {
  const saved = clip.predictions["dense-459"];
  const originalError = Math.abs(result.decision.confidence - saved.score);
  if (
    result.backend !== "wasm" ||
    result.decision.kind !== "target" ||
    result.decision.label !== browserLabel(saved.label) ||
    !Number.isFinite(originalError) ||
    originalError > scoreTolerance
  )
    throw new Error("Original mismatch");

  const { rankedScores, decision } = result.experimental;
  const scores = DESKTOP_LABELS.map(
    (label) => rankedScores.find((row) => row.label === label)?.confidence,
  );
  const { keras, onnx } = reference;
  if (
    decision.kind !== "target" ||
    rankedScores.length !== DESKTOP_LABELS.length ||
    [scores, keras, onnx].some((row) => scoreDesktop(row)?.decision.label !== decision.label) ||
    decision.confidence !== Math.max(...scores)
  )
    throw new Error("Candidate decision mismatch");

  maximum.original = Math.max(maximum.original, originalError);
  maximum.kerasOnnx = Math.max(maximum.kerasOnnx, maxError(keras, onnx));
  maximum.kerasBrowser = Math.max(maximum.kerasBrowser, maxError(keras, scores));
  maximum.onnxBrowser = Math.max(maximum.onnxBrowser, maxError(onnx, scores));
}

export async function experimentalReplay(attempts, parity, worker) {
  const absoluteTolerance = 1e-4;
  if (parity.absoluteTolerance !== absoluteTolerance) throw new Error("Unexpected tolerance");
  const maximum = { original: 0, kerasOnnx: 0, kerasBrowser: 0, onnxBrowser: 0 };
  const trials = [];
  const originalMs = [];
  const experimentalMs = [];
  let improved = 0,
    regressed = 0;
  for (const attempt of attempts) {
    const cue = browserLabel(attempt.cue);
    const control = cue === "idle" || cue === "movement";
    if (
      attempt.excluded !== false ||
      attempt.truncated !== false ||
      (!control && !DESKTOP_LABELS.includes(cue))
    )
      throw new Error("Incomplete prompt");
    const before = [];
    const after = [];
    for (const clip of attempt.clips) {
      if (clip.seq.length !== clip.time_us.length || clip.seq.length !== clip.xyz.length)
        throw new Error("Invalid observations");
      const frames = clip.seq.map((seq, i) => ({ seq, timeUs: clip.time_us[i], xyz: clip.xyz[i] }));
      const result = await worker.predict(frames, liveDesktopPlan);
      compare(result, clip, parity.clips[originalMs.length], maximum);
      before.push(result.decision.label);
      after.push(result.experimental.decision.label);
      // With no other peers the inference timer covers exactly the two engines.
      originalMs.push(result.timings.inferenceMs - result.experimental.inferenceMs);
      experimentalMs.push(result.experimental.inferenceMs);
    }
    if (!control) {
      if (before[0] !== cue && after[0] === cue) improved++;
      if (before[0] === cue && after[0] !== cue) regressed++;
    }
    trials.push({
      cue,
      labels: new Map([
        [primary, before],
        [candidate, after],
      ]),
    });
  }
  if (
    !originalMs.length ||
    originalMs.length !== parity.clips.length ||
    [...originalMs, ...experimentalMs].some((ms) => !Number.isFinite(ms) || ms < 0) ||
    Math.max(...Object.values(maximum)) > absoluteTolerance
  )
    throw new Error("Incomplete or divergent replay");

  const controls = (cue) => {
    const prompts = trials.filter((trial) => trial.cue === cue);
    return {
      prompts: prompts.length,
      activated: prompts.filter((t) => t.labels.get(primary).length).length,
    };
  };
  return {
    format: "signlab-browser-replay/1",
    prompts: trials.length,
    clips: originalMs.length,
    parity: { absoluteTolerance, originalTolerance: scoreTolerance, maximum },
    original: { ...summarize(primary, trials), inferenceMs: distribution(originalMs) },
    experimental: { ...summarize(candidate, trials), inferenceMs: distribution(experimentalMs) },
    improved,
    regressed,
    controls: { idle: controls("idle"), movement: controls("movement") },
  };
}

if (typeof window !== "undefined") {
  window.preparePairedReplay = async () => {
    const worker = await prepareReplayWorker(new AbortController().signal, {
      primary,
      compare: false,
      experimental: true,
    });
    window.runPairedReplay = async ({ attempts, parity }) => {
      try {
        return await experimentalReplay(attempts, parity, worker);
      } finally {
        worker.dispose();
      }
    };
  };
}
