// Disposable browser entry for the CLI. Neither the visitor site nor the local app loads it.
import { diagnosticExport } from "../src/accuracy/diagnosticExport";
import { parseDiagnostics } from "../src/accuracy/diagnosticImport";
import { replayDiagnostics } from "../src/accuracy/diagnosticReplay";
import { prepareReplayInference } from "../src/inference/replayInference";

const presets = {
  "desktop-dense": "dense-459",
  "desktop-tcn": "tcn-439",
  "desktop-lstm": "lstm-417",
};

function label(name) {
  return name === "thank_you" ? "thank you" : name;
}

export async function pairedReplay(value, inference, signal) {
  // Use the exact same validation, clip eligibility, trial attribution and score
  // tolerance as Re-evaluate Saved Attempts. Do not run the detector again.
  const data = parseDiagnostics(value);
  const models = Object.keys(presets);
  if (
    data.format !== "signlab-guided-diagnostics/2" ||
    data.models.length !== models.length ||
    !data.models.every(({ modelId }) => Object.hasOwn(presets, modelId))
  ) {
    throw new Error("Expected all three pinned desktop models");
  }
  data.attempts.sort((a, b) => a.number - b.number);
  const report = await replayDiagnostics(data, inference, models, signal);
  if (report.models.some((row) => row.reproduced !== row.compared)) {
    throw new Error("Original prediction mismatch");
  }
  const missing = { signs: report.signs, idle: report.idle, movement: report.movement };
  let last = -1;
  const attempts = report.attempts.map(({ number, cue, truncated, excluded, clips }, i) => {
    missing[cue === "idle" || cue === "movement" ? cue : "signs"]--;
    const source = data.attempts[i];
    const frames = new Map(source.frames.map((frame) => [frame.seq, frame]));
    const inputs = [];
    for (const [index, clip] of clips.entries()) {
      if (clip.exclusion !== null) {
        const saved = source.clips[index];
        if (!excluded && saved.inPrompt && saved.status === "presented") {
          throw new Error("Incomplete visible clip");
        }
        continue;
      }
      if (!clip.predictions.every((row) => row.reproduced === true)) {
        throw new Error("Missing original prediction");
      }
      const seq = source.clips[index].inputSeq;
      if (seq[0] <= last) throw new Error("Overlapping inputs");
      last = seq.at(-1);
      inputs.push({
        seq,
        time_us: seq.map((id) => frames.get(id).timeUs),
        xyz: seq.map((id) => frames.get(id).xyz),
        predictions: Object.fromEntries(
          clip.predictions.map((p) => [
            presets[p.modelId],
            { label: label(p.label), score: p.score, inference_ms: p.inferenceMs },
          ]),
        ),
      });
    }
    // Keep misses, unavailable first clips and controls in the denominator.
    // A valid extra never promotes a failed first clip into a scorable sign.
    // Preparation and settling frames can surround a prompt with no camera callbacks.
    // A frame with no detected hand is still an observation.
    const observed = source.frames.some(({ seq }) => seq >= source.first && seq <= source.last);
    return { number, cue: label(cue), truncated, excluded: excluded || !observed, clips: inputs };
  });
  return {
    format: "signlab-paired-replay/1",
    purpose: "development",
    detector: data.detection.format,
    originals: Object.fromEntries(
      data.models.map(({ modelId, sha256 }) => [presets[modelId], sha256.slice("sha256:".length)]),
    ),
    attempts,
    missing,
  };
}

if (typeof window !== "undefined") {
  window.exportPairedFixture = (attempts) =>
    JSON.stringify(diagnosticExport(attempts, Object.keys(presets)));
  window.preparePairedReplay = async () => {
    const signal = new AbortController().signal;
    const inference = await prepareReplayInference(signal);
    window.runPairedReplay = async (text) => {
      try {
        return JSON.stringify(await pairedReplay(JSON.parse(text), inference, signal));
      } finally {
        inference.dispose();
      }
    };
  };
}
